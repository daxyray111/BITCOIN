// Each send() resolves to {status, reference}. status: processing | failed | unknown.
// A send() response is never treated as success: only a later provider confirmation is.
// 'unknown' means the provider MAY have paid: funds stay held until reconciled. Never auto-retry.
const c = require('node:crypto');
const M = require('./mpesa');
const env = process.env;
const need = (...k) => k.every((x) => env[x]);
const configured = {
  mpesa: M.configured,
  paypal: () => need('PAYPAL_CLIENT_ID', 'PAYPAL_SECRET'),
  binance: () => need('BINANCE_API_KEY', 'BINANCE_SECRET'),
};
const paypalBase = () => env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';

async function call(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(30000) });
  const body = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body };
}
// A clear 4xx means rejected. Timeouts and 5xx are ambiguous.
const refusal = (r) => ({ status: r.status >= 400 && r.status < 500 && ![408, 409, 429].includes(r.status) ? 'failed' : 'unknown', note: JSON.stringify(r.body).slice(0, 300) });
const basic = (a, b) => 'Basic ' + Buffer.from(a + ':' + b).toString('base64');

async function paypalToken() {
  const r = await call(paypalBase() + '/v1/oauth2/token', { method: 'POST', headers: { authorization: basic(env.PAYPAL_CLIENT_ID, env.PAYPAL_SECRET), 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
  if (!r.ok) throw Object.assign(new Error('PayPal auth failed'), { notSent: true });
  return r.body.access_token;
}
function binanceCall(method, path, params) {
  const q = new URLSearchParams({ ...params, recvWindow: 5000, timestamp: Date.now() }).toString();
  const sig = c.createHmac('sha256', env.BINANCE_SECRET).update(q).digest('hex');
  return call(`https://api.binance.com${path}?${q}&signature=${sig}`, { method, headers: { 'X-MBX-APIKEY': env.BINANCE_API_KEY } });
}

const orderId = (wref) => wref.replace(/-/g, '');
const send = {
  mpesa: M.send,
  async paypal({ wref, dest, amount }) {
    const token = await paypalToken();
    const r = await call(paypalBase() + '/v1/payments/payouts', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ sender_batch_header: { sender_batch_id: wref, email_subject: 'Your withdrawal' }, items: [{ recipient_type: 'EMAIL', receiver: dest, amount: { value: amount.toFixed(2), currency: 'USD' }, sender_item_id: wref }] }) });
    return r.ok ? { status: 'processing', reference: r.body.batch_header.payout_batch_id } : refusal(r);
  },
  async binance({ wref, dest, sats }) {
    const r = await binanceCall('POST', '/sapi/v1/capital/withdraw/apply', { coin: 'BTC', network: 'BTC', address: dest, amount: (sats / 1e8).toFixed(8), withdrawOrderId: orderId(wref) });
    return r.ok && r.body.id ? { status: 'processing', reference: r.body.id } : refusal(r);
  },
};
// Authenticated server-to-provider lookups. Return null while pending.
// {mismatch} means the provider's record differs from ours: never settle it automatically.
const check = {
  async paypal({ reference, wref, dest, amount }) {
    if (!reference) return null;
    const r = await call(`${paypalBase()}/v1/payments/payouts/${encodeURIComponent(reference)}`, { headers: { authorization: 'Bearer ' + await paypalToken() } });
    const item = r.body.items?.[0]; const s = item?.transaction_status;
    if (['FAILED', 'RETURNED', 'BLOCKED', 'REFUNDED', 'REVERSED'].includes(s)) return { status: 'failed', confirmRef: item.transaction_id || item.payout_item_id };
    if (s !== 'SUCCESS') return null;
    const p = item.payout_item || {};
    if (p.sender_item_id !== wref || String(p.receiver).toLowerCase() !== dest || Number(p.amount?.value) !== amount || p.amount?.currency !== 'USD' || !item.transaction_id) return { mismatch: 'PayPal record does not match this request' };
    return { status: 'successful', confirmRef: item.transaction_id };
  },
  async binance({ wref, dest }) {
    const r = await binanceCall('GET', '/sapi/v1/capital/withdraw/history', { withdrawOrderId: orderId(wref) });
    const h = Array.isArray(r.body) ? r.body.find((x) => x.withdrawOrderId === orderId(wref)) : null;
    if (!h) return null; // 6 completed, 1 cancelled, 3 rejected, 5 failure
    if ([1, 3, 5].includes(h.status)) return { status: 'failed', confirmRef: h.id };
    if (h.status !== 6) return null;
    if (h.address !== dest || h.coin !== 'BTC' || !h.txId) return { mismatch: 'Binance record does not match this request' };
    return { status: 'successful', confirmRef: h.txId };
  },
};
module.exports = { configured, send, check };
