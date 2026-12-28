// End-to-end test with a stubbed price and a stubbed PayPal. No real money, no network.
const { spawn } = require('node:child_process');
const db = require('./db');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { totp } = require('../lib/security');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmm-'));
const mock = path.join(dir, 'mock.js');
fs.writeFileSync(mock, `let item,fs=require('fs');global.fetch=async(u,o={})=>{let b;if(u.includes('oauth2'))b={access_token:'t'};else if(o.method==='POST'){item=JSON.parse(o.body).items[0];b={batch_header:{payout_batch_id:'BATCH123'}}}else{const s=fs.existsSync(__dirname+'/status')?fs.readFileSync(__dirname+'/status','utf8'):'PENDING';b={items:[{transaction_status:s,transaction_id:'TXN999',payout_item:item}]}}return new Response(JSON.stringify(b),{status:200})};`);
const hook = 'x'.repeat(40);
let srv, log = '';
const start = () => {
  srv = spawn(process.execPath, ['-r', mock, path.join(__dirname, '..', 'server.js')], { env: { ...process.env, NODE_ENV: 'test', PORT: '3999', DB_FILE: path.join(dir, 'none.db'), DATABASE_URL: db.url, STUB_BTC: '100000', STUB_KES: '130', ADMIN_EMAIL: 'admin@t.co', ADMIN_PASSWORD: 'admin-password-123', ADMIN_TOTP_SECRET: '', MINING_WEBHOOK_SECRET: hook, PAYPAL_CLIENT_ID: 'a', PAYPAL_SECRET: 'b' } });
  srv.stdout.on('data', (d) => (log += d));
};
const jar = {};
async function api(who, p, body, headers = {}) {
  const r = await fetch('http://localhost:3999/api/' + p, body ? { method: 'POST', headers: { 'content-type': 'application/json', cookie: jar[who] || '', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) } : { headers: { cookie: jar[who] || '' } });
  const c = r.headers.get('set-cookie'); if (c) jar[who] = c.split(';')[0];
  return { status: r.status, body: await r.json().catch(() => null) };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await db.create(); start();
  await wait(1200);
  const email = 'jane@t.co';
  assert.equal((await api('u', 'register', { name: 'Jane Doe', email, phone: '0712345678', password: 'long-password-1' })).status, 200);
  await wait(100);
  const code = () => [...log.matchAll(/: (\d{6})/g)].pop()[1];
  assert.equal((await api('u', 'verify', { email, code: code() })).status, 200);
  await api('u', 'motor/start', {}); await wait(1100);
  const sim = (await api('u', 'motor/stop', {})).body;
  assert(sim.totalSats >= 1e8, 'simulator mines ~1 BTC/s');
  assert.equal((await api('u', 'me')).body.realSats, 0, 'simulated coins never become real');
  await api('u', 'kyc', { idType: 'National ID', idNumber: '12345678', dob: '1990-01-01', country: 'Kenya' });
  await api('a', 'admin/login', { email: 'admin@t.co', password: 'admin-password-123' });
  const data = async () => (await api('a', 'admin/data')).body;
  const admin = (id, action, note) => api('a', 'admin/withdrawal', { id, action, note });
  const uid = (await data()).users[0].id;
  await api('a', 'admin/user', { id: uid, action: 'kyc_approve' });
  let n = 0;
  const request = () => api('u', 'withdraw', { method: 'paypal', destination: 'jane@pay.co', amount: 100, channel: 'sms', idempotencyKey: `key-000000000000000${++n}` });
  const balance = async () => (await api('u', 'me')).body.realSats;
  assert.match((await request()).body.error, /email and phone/, 'both contacts required');
  await api('u', 'contact/send', { channel: 'sms' }); await wait(100);
  assert.equal((await api('u', 'contact/verify', { channel: 'sms', code: code() })).status, 200);
  assert.match((await request()).body.error, /Insufficient verified balance/);
  const payout = JSON.stringify({ email, sats: 500000, payoutId: 'pool-tx-0001' });
  const signed = () => { const ts = String(Date.now()); return { 'x-timestamp': ts, 'x-signature': crypto.createHmac('sha256', hook).update(`${ts}.${payout}`).digest('hex') }; };
  assert.equal((await api('x', 'mining/payout', payout, { 'x-timestamp': String(Date.now()), 'x-signature': 'bad' })).status, 401);
  assert.equal((await api('x', 'mining/payout', payout, signed())).body.credited, 500000);
  assert.equal((await api('x', 'mining/payout', payout, signed())).body.duplicate, true);

  let w = (await request()).body; await wait(100);
  assert.equal(w.status, 'pending_verification', JSON.stringify(w));
  assert.match(w.wref, /^BMM-\d{8}-[0-9A-F]{10}$/);
  n--; assert.equal((await request()).body.id, w.id, 'retry returns same request');
  assert.equal(await balance(), 400000, 'held once');
  assert.equal((await admin(w.id, 'approve')).status, 409, 'cannot approve before user confirms');
  assert.equal((await api('u', 'withdraw/confirm', { id: w.id, otp: 'nope' })).status, 400);
  assert.equal((await api('u', 'withdraw/confirm', { id: w.id, otp: code() })).body.status, 'under_review');
  assert.equal((await api('u', 'admin/data')).status, 401);
  const [x, y] = await Promise.all([admin(w.id, 'approve'), admin(w.id, 'approve')]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409], 'double approval pays once');
  assert.equal((await data()).withdrawals[0].status, 'processing', 'accepted by provider is not success');
  assert.equal((await admin(w.id, 'mark_paid', 'screenshot shows paid')).status, 400, 'no manual success');
  await admin(w.id, 'refresh'); assert.equal((await data()).withdrawals[0].status, 'processing');
  fs.writeFileSync(path.join(dir, 'status'), 'SUCCESS'); await admin(w.id, 'refresh');
  let row = (await data()).withdrawals[0];
  assert.equal(row.status, 'successful'); assert.equal(row.confirmRef, 'TXN999');
  assert.deepEqual(row.history.map((h) => h.status), ['pending_verification', 'under_review', 'approved', 'processing', 'successful']);
  assert.equal(await balance(), 400000);

  fs.writeFileSync(path.join(dir, 'status'), 'FAILED');
  w = (await request()).body; await wait(100);
  await api('u', 'withdraw/confirm', { id: w.id, otp: code() });
  await admin(w.id, 'approve'); await admin(w.id, 'refresh'); await admin(w.id, 'refresh');
  assert.equal((await data()).withdrawals[0].status, 'failed');
  assert.equal(await balance(), 400000, 'failed payout returned exactly once');

  w = (await request()).body;
  assert.equal((await api('u', 'withdraw/cancel', { id: w.id })).body.status, 'cancelled');
  assert.equal(await balance(), 400000);
  assert.equal((await data()).integrity.ok, true);
  await assert.rejects(db.query('UPDATE ledger SET sats=999999999'), /append-only/);
  await assert.rejects(db.query('DELETE FROM ledger'), /append-only/);
  console.log('ALL TESTS PASSED');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(async () => { srv.kill(); await db.drop(); fs.rmSync(dir, { recursive: true, force: true }); });
