// M-Pesa scenarios against a MOCK Daraja. This does not contact Safaricom.
const { spawn } = require('node:child_process');
const db = require('./db');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const M = require('../lib/mpesa');
const S = require('../lib/security');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmm-m-'));
fs.writeFileSync(path.join(dir, 'mock.js'), `const fs=require('fs');global.fetch=async(u,o={})=>{
 if(u.includes('oauth'))return new Response(JSON.stringify({access_token:'t'}));
 fs.appendFileSync(__dirname+'/sent.jsonl',JSON.stringify({url:u,body:JSON.parse(o.body)})+'\\n');
 if(fs.existsSync(__dirname+'/network-down')&&u.includes('b2c'))throw new Error('socket timeout');
 return new Response(JSON.stringify({ResponseCode:'0',ConversationID:'AG_'+JSON.parse(o.body).Occasion+JSON.parse(o.body).Occassion}))};`);
const sent = () => fs.existsSync(path.join(dir, 'sent.jsonl')) ? fs.readFileSync(path.join(dir, 'sent.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) : [];
const payments = () => sent().filter((s) => s.url.includes('paymentrequest'));
const hook = 'h'.repeat(40), port = 3996;
let srv, log = '';
const start = (extra = {}) => {
  srv = spawn(process.execPath, ['-r', path.join(dir, 'mock.js'), path.join(__dirname, '..', 'server.js')], { env: { ...process.env, NODE_ENV: 'test', PORT: String(port), DB_FILE: path.join(dir, 'none.db'), DATABASE_URL: db.url, STUB_BTC: '100000', STUB_KES: '130',
    ADMIN_EMAIL: 'admin@t.co', ADMIN_PASSWORD: 'admin-password-123', ADMIN_TOTP_SECRET: '', MINING_WEBHOOK_SECRET: hook, PUBLIC_URL: 'https://example.test', MPESA_ENV: 'sandbox', MPESA_CONSUMER_KEY: 'k', MPESA_CONSUMER_SECRET: 's', MPESA_SHORTCODE: '600000',
    MPESA_INITIATOR: 'api', MPESA_SECURITY_CREDENTIAL: 'enc', MPESA_CALLBACK_TOKEN: 'tok', MPESA_CALLBACK_IPS: '', MPESA_TIMEOUT_MIN: '60', MPESA_QUERY_EVERY_MIN: '60', POLL_MS: '600000', ...extra } });
  srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
};
const jar = {};
async function api(who, p, body, headers = {}) {
  const r = await fetch(`http://localhost:${port}/api/${p}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', cookie: jar[who] || '', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) } : { headers: { cookie: jar[who] || '' } });
  const c = r.headers.get('set-cookie'); if (c) jar[who] = c.split(';')[0];
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const code = () => [...log.matchAll(/: (\d{6})/g)].pop()[1];
const ok = (name) => console.log('  ✓', name);

async function makeUser(who, email, phone) {
  await api(who, 'register', { name: 'Test User', email, phone, password: 'long-password-1' }); await wait(80);
  await api(who, 'verify', { email, code: code() });
  await api(who, 'contact/send', { channel: 'sms' }); await wait(80);
  await api(who, 'contact/verify', { channel: 'sms', code: code() });
  await api(who, 'kyc', { idType: 'National ID', idNumber: '12345678', dob: '1990-01-01', country: 'Kenya' });
  const u = (await api('a', 'admin/data')).body.users.find((x) => x.email === email);
  await api('a', 'admin/user', { id: u.id, action: 'kyc_approve' });
}
async function fund(email, sats) {
  const body = JSON.stringify({ email, sats, payoutId: 'SANDBOX-' + crypto.randomUUID() }), ts = String(Date.now());
  await api('x', 'mining/payout', body, { 'x-timestamp': ts, 'x-signature': crypto.createHmac('sha256', hook).update(`${ts}.${body}`).digest('hex') });
}
let n = 0;
const request = (who, amount = 1300, extra = {}) => api(who, 'withdraw', { method: 'mpesa', amount, currency: 'KES', channel: 'sms', idempotencyKey: `mpesa-test-key-${String(++n).padStart(6, '0')}`, ...extra });
const balance = async () => (await api('u', 'me')).body.realSats;
const row = async (id) => (await api('a', 'admin/data')).body.withdrawals.find((w) => w.id === id);
const admin = (id, action, note) => api('a', 'admin/withdrawal', { id, action, note });
async function submit() {
  const r = await request('u'); assert.equal(r.status, 200, JSON.stringify(r.body)); await wait(80);
  await api('u', 'withdraw/confirm', { id: r.body.id, otp: code() });
  assert.equal((await admin(r.body.id, 'approve')).status, 200);
  return row(r.body.id);
}
const cb = (w, kind, Result, token = 'tok') => api('x', `callbacks/b2c/${token}/${w.id}/${kind}`, { Result });
const result = (w, ResultCode, extra = {}) => ({ ResultCode, ResultDesc: ResultCode ? 'Failed' : 'Done', OriginatorConversationID: w.wref, TransactionID: 'TID' + w.id,
  ResultParameters: { ResultParameter: Object.entries(ResultCode ? {} : { TransactionReceipt: 'RCPT' + w.id, TransactionAmount: w.amount, ...extra }).map(([Key, Value]) => ({ Key, Value })) } });
const statusResult = (w, TransactionStatus) => ({ ResultCode: 0, OriginatorConversationID: 'the-query-id', ResultParameters: { ResultParameter: Object.entries({ OriginatorConversationID: w.wref, TransactionStatus, ReceiptNo: 'RCPT' + w.id, Amount: w.amount }).map(([Key, Value]) => ({ Key, Value })) } });

(async () => {
  await db.create(); start();
  await wait(1200);
  for (const p of ['0712345678', '254712345678', '+254 712 345 678']) assert.equal(M.safaricomNumber(p), '254712345678');
  assert.equal(M.safaricomNumber('0112345678'), '254112345678');
  for (const p of ['0812345678', '12345', '2557123456789']) assert.equal(M.safaricomNumber(p), null);
  ok('phone formats 07, 01, 254');
  await api('a', 'admin/login', { email: 'admin@t.co', password: 'admin-password-123' });
  await api('a', 'admin/settings', { mpesa_fees: '1000:15,150000:30' });
  await makeUser('u', 'jane@t.co', '0712345678');
  await makeUser('bad', 'bad@t.co', '447700900123');
  await fund('bad@t.co', 100000);
  assert.match((await request('bad')).body.error, /Safaricom format/); ok('invalid phone number refused');

  assert.match((await request('u')).body.error, /Insufficient verified balance/); ok('user with insufficient balance refused');
  await fund('jane@t.co', 10000000);

  let w = await submit();
  assert.equal(w.status, 'processing');
  assert.equal(w.amount, 1270); assert.equal(w.feeKes, 30);
  const req = payments().at(-1).body;
  assert.equal(req.PartyB, '254712345678'); assert.equal(req.Amount, 1270); assert.equal(req.OriginatorConversationID, w.wref);
  assert(req.ResultURL.startsWith('https://') && !/mpesa|safaricom/i.test(req.ResultURL));
  const held = await balance(); assert.equal(held, 9990000);
  assert.equal((await cb(w, 'result', result(w, 0), 'wrong')).status, 404);
  await cb(w, 'result', result(w, 0, { TransactionAmount: 1 })); assert.equal((await row(w.id)).status, 'processing'); ok('forged token and wrong amount cannot mark success');
  await cb(w, 'result', result(w, 0, { B2CUtilityAccountAvailableFunds: 5000 })); await cb(w, 'result', result(w, 0));
  w = await row(w.id); assert.equal(w.status, 'successful'); assert.equal(w.receipt, 'RCPT' + w.id); assert.equal(await balance(), held); ok('successful payment, receipt saved, repeat callback ignored');

  w = await submit();
  await cb(w, 'result', result(w, 2040)); await cb(w, 'result', result(w, 2040));
  assert.equal((await row(w.id)).status, 'failed'); assert.equal(await balance(), held); ok('failed payment refunds exactly once');
  w = await submit(); await cb(w, 'result', result(w, 1));
  assert.equal((await row(w.id)).status, 'failed'); assert.equal(await balance(), held); ok('business float insufficient: failed and refunded');

  w = await submit(); await cb(w, 'timeout', { ResultCode: 1 });
  assert.equal((await row(w.id)).status, 'timed_out'); assert(await balance() < held, 'funds stay held');
  assert.equal((await request('u')).status, 409);
  assert.equal((await admin(w.id, 'refresh')).status, 200);
  const q = sent().at(-1); assert(q.url.includes('transactionstatus')); assert.equal(q.body.OriginalConversationID, w.wref);
  await cb(w, 'status', statusResult(w, 'Completed'));
  assert.equal((await row(w.id)).status, 'successful'); ok('timeout held, then reconciled as successful by status query');

  const before = await balance();
  fs.writeFileSync(path.join(dir, 'network-down'), '');
  const count = payments().length;
  w = await submit(); assert.equal(w.status, 'timed_out'); assert.equal(payments().length, count + 1); fs.unlinkSync(path.join(dir, 'network-down'));
  await cb(w, 'status', { ResultCode: 2032, ResultDesc: 'query failed' }); assert.equal((await row(w.id)).status, 'timed_out');
  await cb(w, 'status', statusResult(w, 'Failed'));
  assert.equal((await row(w.id)).status, 'failed'); assert.equal(await balance(), before); ok('network timeout: never resent, refunded only on provider failure');

  const key = { idempotencyKey: 'the-same-key-000001' };
  const [x, y] = await Promise.all([request('u', 1300, key), request('u', 1300, key)]);
  assert.equal(x.body.id, y.body.id); assert.equal((await request('u')).status, 409); assert.equal(await balance(), before - 10000);
  assert.equal((await api('u', 'withdraw/cancel', { id: x.body.id })).body.status, 'cancelled'); assert.equal(await balance(), before); ok('duplicate request creates one hold; cancel releases it');

  const report = (await api('a', 'admin/mpesa-report')).body; assert(report.includes('RCPT') && !report.includes('254712345678'));
  assert.equal((await api('u', 'admin/mpesa-report')).status, 401);
  assert.equal((await api('a', 'admin/data')).body.integrity.ok, true); ok('report masks phones, admin only, ledger intact');

  // Admin motor and direct send.
  const owed = async () => (await api('a', 'admin/data')).body.totals.liabilitySats, owedBefore = await owed();
  await api('a', 'admin/motor', { action: 'start' }); await wait(50);
  const motor = (await api('a', 'admin/motor', { action: 'stop' })).body; assert(motor.totalSats > 0);
  assert.equal(await owed(), owedBefore); ok('admin motor counts, creates no balance');
  const send = (otp, extra = {}) => api('a', 'admin/send', { phone: '0712345678', amount: 500, otp, idempotencyKey: 'admin-send-key-0001', ...extra });
  assert.equal((await send('000000')).status, 503); assert.equal((await api('u', 'admin/send', {})).status, 401); ok('admin send refused without 2FA or admin session');

  const totpSecret = 'JBSWY3DPEHPK3PXP', at = (d) => S.totp(totpSecret, Math.floor(Date.now() / 30000) + d);
  srv.kill(); await wait(300); start({ ADMIN_TOTP_SECRET: totpSecret }); await wait(1200);
  assert.equal((await api('a', 'admin/login', { email: 'admin@t.co', password: 'admin-password-123', otp: at(-1) })).status, 200);
  const sentBefore = payments().length;
  assert.match((await send('000000')).body.error, /2FA/);
  const code0 = at(0);
  const first = (await send(code0)).body; assert.equal(first.status, 'processing', JSON.stringify(first));
  assert.equal((await send(code0)).body.id, first.id); assert.equal(payments().length, sentBefore + 1);
  assert.match((await send(code0, { idempotencyKey: 'admin-send-key-0002' })).body.error, /2FA/); assert.equal(payments().length, sentBefore + 1); ok('admin send pays once, a 2FA code cannot be reused');
  const sendRow = async () => (await api('a', 'admin/data')).body.sends[0];
  const s1 = { id: 's' + first.id, wref: first.wref, amount: 500 };
  await cb(s1, 'result', result(s1, 0, { TransactionAmount: 1 })); assert.equal((await sendRow()).status, 'processing');
  await cb(s1, 'timeout', { ResultCode: 1 }); assert.equal((await sendRow()).status, 'unclear');
  assert.equal((await api('a', 'admin/send/check', { id: first.id })).status, 200);
  await cb(s1, 'status', statusResult(s1, 'Completed')); assert.equal((await sendRow()).status, 'successful');
  await cb(s1, 'result', result(s1, 1)); assert.equal((await sendRow()).status, 'successful'); ok('admin send settles only from a matching provider result');
  console.log('ALL M-PESA TESTS PASSED');
})().catch((e) => { console.error(e); console.error(log.slice(-1500)); process.exitCode = 1; }).finally(async () => { srv.kill(); await db.drop(); fs.rmSync(dir, { recursive: true, force: true }); });
