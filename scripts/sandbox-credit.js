// SANDBOX ONLY: gives a test user a test balance through the signed payout endpoint.
// Usage: node --env-file=.env scripts/sandbox-credit.js user@example.com 500000
const c = require('node:crypto');
const e = process.env;
if (e.NODE_ENV === 'production' || e.MPESA_ENV === 'production') { console.error('Refusing to run against production'); process.exit(1); }
const [email, sats] = process.argv.slice(2);
const body = JSON.stringify({ email, sats: Number(sats), payoutId: 'SANDBOX-' + Date.now() });
const ts = String(Date.now());
fetch(`http://localhost:${e.PORT || 3000}/api/mining/payout`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-timestamp': ts, 'x-signature': c.createHmac('sha256', e.MINING_WEBHOOK_SECRET).update(`${ts}.${body}`).digest('hex') } })
  .then(async (r) => console.log(r.status, await r.text()));
