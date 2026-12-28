// Safaricom Daraja: B2C payment, Transaction Status query, phone and charge rules.
const env = process.env;
const live = () => env.MPESA_ENV === 'production';
const base = () => live() ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';

// Sandbox must never move real balances in production, and live needs an explicit switch after Safaricom approval.
function configured() {
  const keys = ['MPESA_CONSUMER_KEY', 'MPESA_CONSUMER_SECRET', 'MPESA_SHORTCODE', 'MPESA_INITIATOR', 'MPESA_SECURITY_CREDENTIAL', 'MPESA_CALLBACK_TOKEN', 'PUBLIC_URL'];
  if (!keys.every((k) => env[k]) || !env.PUBLIC_URL.startsWith('https://')) return false;
  if (live()) return env.NODE_ENV === 'production' && env.MPESA_LIVE_APPROVED === 'yes' && !!env.MPESA_CALLBACK_IPS;
  return env.NODE_ENV !== 'production';
}
// Accepts 07XXXXXXXX, 01XXXXXXXX, 2547XXXXXXXX, 2541XXXXXXXX (with optional + and spaces).
function safaricomNumber(v) {
  let p = String(v || '').replace(/[\s()+-]/g, '');
  if (/^0[17]\d{8}$/.test(p)) p = '254' + p.slice(1);
  return /^254[17]\d{8}$/.test(p) ? p : null;
}
// Bands are "upToKES:chargeKES,..." set by the administrator. Empty means no charge.
function parseBands(s) {
  return String(s || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
    const [upTo, fee] = x.split(':').map(Number);
    if (!(upTo > 0) || !Number.isInteger(fee) || fee < 0) throw new Error('Charges must look like 1000:15,5000:30');
    return [upTo, fee];
  }).sort((a, b) => a[0] - b[0]);
}
const feeFor = (kes, bands) => !bands.length ? 0 : (bands.find(([upTo]) => kes <= upTo) || bands.at(-1))[1];

async function call(path, opts) {
  const r = await fetch(base() + path, { ...opts, signal: AbortSignal.timeout(30000) });
  return { status: r.status, ok: r.ok, body: await r.json().catch(() => ({})) };
}
async function token() {
  try {
    const r = await call('/oauth/v1/generate?grant_type=client_credentials', { headers: { authorization: 'Basic ' + Buffer.from(env.MPESA_CONSUMER_KEY + ':' + env.MPESA_CONSUMER_SECRET).toString('base64') } });
    if (!r.ok || !r.body.access_token) throw new Error('refused');
    return r.body.access_token;
  } catch { throw Object.assign(new Error('Daraja authentication failed'), { notSent: true }); }
}
const post = async (path, body) => call(path, { method: 'POST', headers: { authorization: 'Bearer ' + await token(), 'content-type': 'application/json' }, body: JSON.stringify(body) });
// Safaricom rejects callback URLs containing words such as "mpesa", hence "b2c".
const callback = (id, kind) => `${env.PUBLIC_URL}/api/callbacks/b2c/${env.MPESA_CALLBACK_TOKEN}/${id}/${kind}`;

async function send({ id, wref, dest, amount }) {
  const r = await post('/mpesa/b2c/v3/paymentrequest', { OriginatorConversationID: wref, InitiatorName: env.MPESA_INITIATOR, SecurityCredential: env.MPESA_SECURITY_CREDENTIAL,
    CommandID: 'BusinessPayment', Amount: amount, PartyA: env.MPESA_SHORTCODE, PartyB: dest, Remarks: 'Withdrawal', QueueTimeOutURL: callback(id, 'timeout'), ResultURL: callback(id, 'result'), Occassion: wref });
  if (r.ok && r.body.ResponseCode === '0') return { status: 'processing', reference: r.body.ConversationID };
  const rejected = r.status >= 400 && r.status < 500 && ![408, 409, 429].includes(r.status);
  return { status: rejected ? 'failed' : 'unknown', note: String(r.body.errorMessage || r.body.ResponseDescription || 'HTTP ' + r.status).slice(0, 200) };
}
// Asynchronous: the answer arrives on the /status callback.
async function queryStatus({ id, wref }) {
  const r = await post('/mpesa/transactionstatus/v1/query', { Initiator: env.MPESA_INITIATOR, SecurityCredential: env.MPESA_SECURITY_CREDENTIAL, CommandID: 'TransactionStatusQuery',
    OriginalConversationID: wref, PartyA: env.MPESA_SHORTCODE, IdentifierType: '4', ResultURL: callback(id, 'status'), QueueTimeOutURL: callback(id, 'status-timeout'), Remarks: 'Reconcile', Occasion: wref });
  return r.ok && r.body.ResponseCode === '0';
}
const params = (result) => Object.fromEntries([].concat(result?.ResultParameters?.ResultParameter || []).map((p) => [p.Key, p.Value]));
module.exports = { live, configured, safaricomNumber, parseBands, feeFor, send, queryStatus, params };
