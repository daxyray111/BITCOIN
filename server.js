const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const S = require('./lib/security');
const D = require('./lib/db');
const market = require('./lib/market');
const pay = require('./lib/payments');
const deliver = require('./lib/notifier');
const M = require('./lib/mpesa');
const { get, all, run, tx } = D;

const SIM_SATS_PER_MS = 100000; // 1 BTC per second, SIMULATED
const PUBLIC = process.env.PUBLIC_URL || '';
if (S.prod && (!process.env.ADMIN_TOTP_SECRET || !PUBLIC.startsWith('https://'))) throw new Error('Production requires ADMIN_TOTP_SECRET and an https PUBLIC_URL');

class Err extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (m, s = 400) => { throw new Err(s, m); };
const str = (v, name, min = 1, max = 200) => { v = String(v ?? '').trim(); if (v.length < min || v.length > max) fail(`${name} is invalid`); return v; };
const phoneNorm = (v) => { let p = String(v || '').replace(/[\s+()-]/g, ''); if (/^0\d{9}$/.test(p)) p = '254' + p.slice(1); if (!/^\d{10,15}$/.test(p)) fail('Enter a valid phone number'); return p; };
const emailNorm = (v) => { const e = str(v, 'Email', 5, 120).toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) fail('Enter a valid email'); return e; };
const password = (v) => { if (String(v || '').length < 10 || String(v).length > 128) fail('Password must be 10 to 128 characters'); return String(v); };

const hits = new Map();
function limit(key, max, ms) {
  const now = Date.now(); const h = (hits.get(key) || []).filter((t) => now - t < ms); h.push(now); hits.set(key, h);
  if (h.length > max) fail('Too many attempts. Please wait and try again.', 429);
}
async function sendCode(user, purpose, channel) {
  const code = String(crypto.randomInt(100000, 1000000));
  await run('INSERT INTO codes(user_id,purpose,hash,expires,tries) VALUES(?,?,?,?,0) ON CONFLICT (user_id,purpose) DO UPDATE SET hash=excluded.hash, expires=excluded.expires, tries=0', user.id, purpose, S.lookup(code), Date.now() + 600000);
  await deliver(channel === 'sms' ? 'sms' : 'email', channel === 'sms' ? S.decrypt(user.phone_enc) : user.email, code);
}
async function useCode(uid, purpose, code) {
  const c = await get('SELECT * FROM codes WHERE user_id=? AND purpose=?', uid, purpose);
  if (!c || c.expires < Date.now() || c.tries >= 5) fail('Code expired. Request a new one.');
  // Count the attempt and test the limit in one statement, so parallel guesses cannot exceed it.
  if (!(await run('UPDATE codes SET tries=tries+1 WHERE user_id=? AND purpose=? AND tries<5', uid, purpose)).changes) fail('Code expired. Request a new one.');
  if (!S.safeEqual(c.hash, S.lookup(String(code)))) fail('Incorrect code');
  if (!(await run('DELETE FROM codes WHERE user_id=? AND purpose=? AND hash=?', uid, purpose, c.hash)).changes) fail('Code expired. Request a new one.');
}
async function startSession(res, userId, role) {
  const token = crypto.randomBytes(32).toString('hex');
  const hours = role === 'admin' ? 2 : 24;
  await run('INSERT INTO sessions VALUES(?,?,?,?)', S.sha(token), userId, role, Date.now() + hours * 3600000);
  res.setHeader('set-cookie', `${role === 'admin' ? 'asid' : 'sid'}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${hours * 3600}${S.prod ? '; Secure' : ''}`);
}
const cookie = (req, n) => (req.headers.cookie || '').match(new RegExp('(?:^|; )' + n + '=([a-f0-9]{64})'))?.[1];
async function auth(req, role) {
  const t = cookie(req, role === 'admin' ? 'asid' : 'sid');
  const s = t && await get('SELECT * FROM sessions WHERE token=? AND role=? AND expires>?', S.sha(t), role, Date.now());
  if (!s) fail('Please sign in', 401);
  if (role === 'admin') return { id: 0 };
  const u = await get('SELECT * FROM users WHERE id=?', s.user_id);
  if (u.status !== 'active') fail('Account suspended. Contact support.', 403);
  return u;
}
async function check2fa(user, code) {
  if (!user.totp_enc) return;
  const step = S.totpStep(S.decrypt(user.totp_enc), code, user.totp_last);
  if (!step) fail('Enter a current 2FA code (each code works once)', 401);
  if (!(await run('UPDATE users SET totp_last=? WHERE id=? AND totp_last<?', step, user.id, step)).changes) fail('Enter a current 2FA code (each code works once)', 401);
  user.totp_last = step;
}

async function simStats(uid) {
  const now = Date.now();
  const midnight = Math.floor((now + 3 * 3600000) / 86400000) * 86400000 - 3 * 3600000; // Nairobi day
  let total = 0, today = 0, active = null;
  for (const s of await all('SELECT * FROM sim_sessions WHERE user_id=?', uid)) {
    const end = s.stopped ?? now;
    total += (end - s.started) * SIM_SATS_PER_MS;
    today += Math.max(0, end - Math.max(s.started, midnight)) * SIM_SATS_PER_MS;
    if (!s.stopped) active = s;
  }
  return { active: !!active, sessionMs: active ? now - active.started : 0, totalSats: total, todaySats: today, satsPerSecond: SIM_SATS_PER_MS * 1000 };
}
const view = (w) => ({ id: w.id, wref: w.wref, method: w.method, destination: mask(S.decrypt(w.dest_enc)), sats: w.sats, amount: w.amount, currency: w.currency, status: w.status,
  reference: w.reference, usd: Math.round(w.sats / 1e8 * w.btc_usd * 100) / 100, feeKes: w.fee_kes, receipt: w.method === 'mpesa' && w.status === 'successful' ? w.confirm_ref : null, confirmStatus: w.confirm_status, confirmRef: w.confirm_ref, confirmedAt: w.confirmed_at, note: w.note, created: w.created });
const mask = (v) => v.length < 8 ? '****' : v.slice(0, 4) + '…' + v.slice(-4);
const OPEN = "('pending_verification','under_review','approved','processing','timed_out')";

// The only allowed moves. Successful, Failed, Rejected and Cancelled are final.
const NEXT = { pending_verification: ['under_review', 'cancelled', 'rejected'], under_review: ['approved', 'rejected', 'cancelled'], approved: ['processing'], processing: ['successful', 'failed', 'timed_out'], timed_out: ['successful', 'failed'] };
const RELEASES = ['failed', 'rejected', 'cancelled'];
const history = (id, status, actor, note) => run('INSERT INTO withdrawal_history(withdrawal_id,status,actor,note,created) VALUES(?,?,?,?,?)', id, status, actor, note ?? null, Date.now());
const getW = (id) => get('SELECT * FROM withdrawals WHERE id=?', id);
// Single place where a withdrawal changes state. Failed or rejected returns the held funds exactly once.
async function move(id, status, actor, extra = {}) {
  return await tx(async () => {
    const w = await getW(id);
    if (!w || !NEXT[w.status]?.includes(status)) return false;
    if (status === 'successful' && !(actor === 'provider' && extra.confirmRef)) throw new Error('success requires provider confirmation');
    await run('UPDATE withdrawals SET status=?, reference=COALESCE(?,reference), note=COALESCE(?,note), confirm_status=COALESCE(?,confirm_status), confirm_ref=COALESCE(?,confirm_ref), confirmed_at=COALESCE(?,confirmed_at), updated=? WHERE id=?',
      status, extra.reference ?? null, extra.note ?? null, extra.confirmStatus ?? null, extra.confirmRef ?? null, actor === 'provider' ? Date.now() : null, Date.now(), id);
    await history(id, status, actor, extra.note);
    if (RELEASES.includes(status)) await D.post(w.user_id, 'release', w.sats, `release:${id}`);
    await D.notify(w.user_id, `Withdrawal ${w.wref} is now ${status.replace('_', ' ')}.`);
    return true;
  });
}
// Everything that must be true both when the user confirms and when the admin approves.
function eligibility(u) {
  if (u.status !== 'active') fail('Account is not active', 403);
  if (!u.email_verified || !u.phone_verified) fail('Verify both your email and phone number first', 403);
  if (u.kyc_status !== 'approved') fail('Complete identity verification (KYC) first', 403);
}
async function riskFlags(u, w) {
  const f = [];
  if (await get('SELECT 1 FROM withdrawals WHERE dest_hash=? AND user_id<>?', w.destHash, u.id)) f.push('destination used by another account');
  if (Date.now() - u.created < 86400000) f.push('account under 24h old');
  if (w.method === 'binance' && Date.now() - u.binance_changed < 86400000) f.push('Binance address changed in last 24h');
  if (w.usd >= 500) f.push('large amount');
  if (!await get("SELECT 1 FROM withdrawals WHERE user_id=? AND status='successful'", u.id)) f.push('first withdrawal');
  return f;
}
async function refresh(w) {
  if (!pay.check[w.method] || w.status !== 'processing') return;
  const r = await pay.check[w.method]({ ...w, dest: S.decrypt(w.dest_enc) });
  if (r?.mismatch) { await run("UPDATE withdrawals SET confirm_status='mismatch' WHERE id=?", w.id); await D.flag(w.user_id, 'high', 'confirmation_mismatch', `${w.wref}: ${r.mismatch}`); }
  else if (r) await move(w.id, r.status, 'provider', { confirmRef: r.confirmRef, confirmStatus: r.status === 'successful' ? 'confirmed' : 'provider_failed' });
}
async function dispatch(id, actor) {
  const w = await getW(id);
  // Claim before calling the provider so a double click cannot send twice.
  if (w.status !== 'under_review' || !await move(id, 'approved', actor)) fail('Already handled', 409);
  await move(id, 'processing', 'system', { confirmStatus: 'awaiting_provider' });
  let r;
  try { r = await pay.send[w.method]({ id, wref: w.wref, dest: S.decrypt(w.dest_enc), amount: w.amount, sats: w.sats }); }
  catch (e) { r = { status: e.notSent ? 'failed' : 'unknown', note: e.message }; }
  if (r.status === 'failed') return await move(id, 'failed', 'system', { note: r.note, confirmStatus: 'refused' });
  await run('UPDATE withdrawals SET reference=COALESCE(?,reference), note=COALESCE(?,note) WHERE id=?', r.reference ?? null, r.note ?? null, id);
  if (r.status !== 'unknown') return;
  if (w.method === 'mpesa') await move(id, 'timed_out', 'system', { confirmStatus: 'unclear', note: r.note });
  else await run("UPDATE withdrawals SET confirm_status='unclear' WHERE id=? AND status='processing'", id);
}
async function askSafaricom(w) {
  await run('UPDATE withdrawals SET queried_at=? WHERE id=?', Date.now(), w.id);
  return M.queryStatus(w);
}
let polling = false;
async function poll() {
  if (polling) return; polling = true;
  try {
    await expireUnconfirmed();
    const late = Date.now() - Number(process.env.MPESA_TIMEOUT_MIN || 5) * 60000;
    for (const w of await all("SELECT id FROM withdrawals WHERE method='mpesa' AND status='processing' AND updated<?", late)) await move(w.id, 'timed_out', 'system', { note: 'No result received in time', confirmStatus: 'unclear' });
    if (pay.configured.mpesa()) for (const w of await all("SELECT * FROM withdrawals WHERE method='mpesa' AND status='timed_out' AND queried_at<?", Date.now() - Number(process.env.MPESA_QUERY_EVERY_MIN || 5) * 60000)) await askSafaricom(w).catch((e) => console.warn('status query:', e.message));
    for (const w of await all("SELECT * FROM withdrawals WHERE status='processing' AND method<>'mpesa'")) await refresh(w).catch((e) => console.warn('confirm:', e.message));
  } finally { polling = false; }
}
const expireUnconfirmed = async () => { for (const w of await all("SELECT id FROM withdrawals WHERE status='pending_verification' AND created<?", Date.now() - 600000)) await move(w.id, 'cancelled', 'system', { note: 'Not confirmed within 10 minutes' }); };

const R = {};
const route = (key, fn) => (R[key] = fn);

route('POST /api/register', async (req, res, b, ip) => {
  limit('reg:' + ip, 10, 3600000);
  const name = str(b.name, 'Full name', 3, 80), email = emailNorm(b.email), phone = phoneNorm(b.phone), pw = password(b.password);
  if (await get('SELECT 1 FROM users WHERE email=? OR phone_hash=?', email, S.lookup(phone))) fail('An account with that email or phone already exists');
  const ref = b.ref ? await get('SELECT id FROM users WHERE ref_code=?', String(b.ref).toUpperCase()) : null;
  const created = await get('INSERT INTO users(name,email,phone_enc,phone_hash,password,ref_code,referred_by,created) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id',
    name, email, S.encrypt(phone), S.lookup(phone), S.hashPassword(pw), 'BMM' + crypto.randomBytes(4).toString('hex').toUpperCase(), ref?.id ?? null, Date.now());
  if (!created) fail('An account with that email or phone already exists');
  const u = await get('SELECT * FROM users WHERE id=?', created.id);
  if (ref) await D.notify(ref.id, `${name.split(' ')[0]} joined with your referral code.`);
  await sendCode(u, b.channel === 'sms' ? 'verify_sms' : 'verify_email', b.channel);
  return { message: 'Account created. Enter the code we sent you.' };
});
route('POST /api/verify', async (req, res, b, ip) => {
  limit('ver:' + ip, 20, 900000);
  const u = await get('SELECT * FROM users WHERE email=?', emailNorm(b.email)) || fail('Incorrect code');
  if (u.verified) fail('Already verified. Please sign in.');
  const c = await get("SELECT purpose FROM codes WHERE user_id=? AND purpose IN ('verify_email','verify_sms') ORDER BY expires DESC", u.id) || fail('Code expired. Request a new one.');
  await useCode(u.id, c.purpose, b.code);
  await run(`UPDATE users SET verified=1, ${c.purpose === 'verify_sms' ? 'phone_verified' : 'email_verified'}=1 WHERE id=?`, u.id);
  await D.notify(u.id, 'Welcome! Start your motor to try the simulator.');
  await startSession(res, u.id, 'user');
  return { ok: true };
});
route('POST /api/resend', async (req, res, b, ip) => {
  limit('send:' + ip, 5, 900000);
  const u = await get('SELECT * FROM users WHERE email=? AND verified=0', emailNorm(b.email));
  if (u) await sendCode(u, b.channel === 'sms' ? 'verify_sms' : 'verify_email', b.channel);
  return { message: 'If the account needs verification, a code was sent.' };
});
route('POST /api/login', async (req, res, b, ip) => {
  const email = emailNorm(b.email);
  limit('login:' + ip, 30, 900000); limit('login:' + email, 8, 900000);
  const u = await get('SELECT * FROM users WHERE email=?', email);
  if (!u || !S.checkPassword(b.password, u.password)) { await D.flag(u?.id ?? null, 'low', 'failed_login', `${email} from ${ip}`); fail('Wrong email or password', 401); }
  if (!u.verified) { await sendCode(u, 'verify_email', 'email'); return { needsVerification: true }; }
  if (u.status !== 'active') fail('Account suspended. Contact support.', 403);
  if (u.totp_enc && !b.otp) return { needs2fa: true };
  await check2fa(u, b.otp);
  await startSession(res, u.id, 'user');
  return { ok: true };
});
route('POST /api/forgot', async (req, res, b, ip) => {
  limit('send:' + ip, 5, 900000);
  const u = await get('SELECT * FROM users WHERE email=?', emailNorm(b.email));
  if (u) await sendCode(u, 'reset', b.channel);
  return { message: 'If that account exists, a reset code was sent.' };
});
route('POST /api/reset', async (req, res, b, ip) => {
  limit('ver:' + ip, 20, 900000);
  const u = await get('SELECT * FROM users WHERE email=?', emailNorm(b.email)) || fail('Incorrect code');
  const pw = password(b.password);
  await useCode(u.id, 'reset', b.code);
  await run('UPDATE users SET password=? WHERE id=?', S.hashPassword(pw), u.id);
  await run("DELETE FROM sessions WHERE user_id=? AND role='user'", u.id);
  await D.notify(u.id, 'Your password was reset.');
  return { message: 'Password updated. Please sign in.' };
});
route('POST /api/logout', async (req, res) => {
  for (const n of ['sid', 'asid']) { const t = cookie(req, n); if (t) await run('DELETE FROM sessions WHERE token=?', S.sha(t)); }
  res.setHeader('set-cookie', ['sid=; Max-Age=0; Path=/', 'asid=; Max-Age=0; Path=/']);
  return { ok: true };
});

route('GET /api/market', async () => {
  const [b, k] = await Promise.all([market.btc(), market.kes()]);
  return { btc: b, kes: k };
});
route('GET /api/history', async () => (await market.history()) || { value: [] });

route('GET /api/me', async (req) => {
  const u = await auth(req, 'user');
  await expireUnconfirmed();
  const w = await all('SELECT * FROM withdrawals WHERE user_id=? ORDER BY id DESC', u.id);
  return {
    name: u.name, email: u.email, phone: mask(S.decrypt(u.phone_enc)), kyc: u.kyc_status, twoFactor: !!u.totp_enc, emailVerified: !!u.email_verified, phoneVerified: !!u.phone_verified, binance: u.binance_enc ? mask(S.decrypt(u.binance_enc)) : null,
    refCode: u.ref_code, referrals: (await all('SELECT name, verified, created FROM users WHERE referred_by=?', u.id)).map((r) => ({ name: r.name.split(' ')[0], verified: !!r.verified, created: r.created })),
    sim: await simStats(u.id), realSats: await D.balance(u.id),
    ledger: await all('SELECT type, sats, ref, created FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 200', u.id),
    sessions: await all('SELECT started, stopped FROM sim_sessions WHERE user_id=? ORDER BY id DESC LIMIT 50', u.id),
    withdrawals: w.map(view),
    notifications: await all('SELECT message, seen, created FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 30', u.id),
    tickets: await all('SELECT subject, message, reply, created FROM tickets WHERE user_id=? ORDER BY id DESC', u.id),
    providers: { mpesa: pay.configured.mpesa(), paypal: pay.configured.paypal(), binance: pay.configured.binance() },
    minUsd: Number(await D.setting('min_withdrawal_usd')),
    mpesa: { phone: M.safaricomNumber(S.decrypt(u.phone_enc)), bands: M.parseBands(await D.setting('mpesa_fees')), minKes: Number(await D.setting('mpesa_min_kes')), maxKes: Number(await D.setting('mpesa_max_kes')), sandbox: !M.live(), logo: fs.existsSync(path.join(__dirname, 'public', 'mpesa-logo.png')) },
  };
});
route('POST /api/motor/start', async (req) => {
  const u = await auth(req, 'user');
  if (!await get('SELECT 1 FROM sim_sessions WHERE user_id=? AND stopped IS NULL', u.id)) await run('INSERT INTO sim_sessions(user_id,started) VALUES(?,?) ON CONFLICT DO NOTHING', u.id, Date.now());
  return await simStats(u.id);
});
route('POST /api/motor/stop', async (req) => {
  const u = await auth(req, 'user');
  await run('UPDATE sim_sessions SET stopped=? WHERE user_id=? AND stopped IS NULL', Date.now(), u.id);
  return await simStats(u.id);
});
route('POST /api/notifications/read', async (req) => { await run('UPDATE notifications SET seen=1 WHERE user_id=?', (await auth(req, 'user')).id); return { ok: true }; });
route('POST /api/contact/send', async (req, res, b) => {
  const u = await auth(req, 'user'); limit('contact:' + u.id, 5, 900000);
  const ch = b.channel === 'sms' ? 'sms' : 'email';
  await sendCode(u, 'contact_' + ch, ch);
  return { message: `Code sent by ${ch === 'sms' ? 'SMS' : 'email'}` };
});
route('POST /api/contact/verify', async (req, res, b) => {
  const u = await auth(req, 'user');
  const ch = b.channel === 'sms' ? 'sms' : 'email';
  await useCode(u.id, 'contact_' + ch, b.code);
  await run(`UPDATE users SET ${ch === 'sms' ? 'phone_verified' : 'email_verified'}=1 WHERE id=?`, u.id);
  return { message: ch === 'sms' ? 'Phone number verified' : 'Email verified' };
});
route('POST /api/kyc', async (req, res, b) => {
  const u = await auth(req, 'user');
  if (u.kyc_status === 'approved') fail('Already verified');
  const data = { idType: str(b.idType, 'ID type', 2, 30), idNumber: str(b.idNumber, 'ID number', 5, 30), dob: str(b.dob, 'Date of birth', 10, 10), country: str(b.country, 'Country', 2, 60) };
  const age = (Date.now() - Date.parse(data.dob)) / 31557600000;
  if (!(age >= 18)) fail('You must be at least 18');
  await run("UPDATE users SET kyc_status='pending', kyc_enc=? WHERE id=?", S.encrypt(JSON.stringify(data)), u.id);
  return { message: 'Submitted for review' };
});
route('POST /api/2fa/setup', async (req) => {
  const u = await auth(req, 'user'); if (u.totp_enc) fail('2FA is already on');
  const secret = S.newTotpSecret();
  await run('UPDATE users SET totp_pending=? WHERE id=?', S.encrypt(secret), u.id);
  return { secret, uri: `otpauth://totp/BitcoinMotorMiner:${encodeURIComponent(u.email)}?secret=${secret}&issuer=BitcoinMotorMiner` };
});
route('POST /api/2fa/enable', async (req, res, b) => {
  const u = await auth(req, 'user'); limit('2fa:' + u.id, 8, 900000);
  const step = u.totp_pending && S.totpStep(S.decrypt(u.totp_pending), b.otp);
  if (!step) fail('Incorrect code');
  await run('UPDATE users SET totp_enc=totp_pending, totp_pending=NULL, totp_last=? WHERE id=?', step, u.id);
  return { message: '2FA enabled' };
});
route('POST /api/password', async (req, res, b) => {
  const u = await auth(req, 'user'); limit('pw:' + u.id, 8, 900000);
  if (!S.checkPassword(b.current, u.password)) fail('Current password is wrong');
  await check2fa(u, b.otp);
  await run('UPDATE users SET password=? WHERE id=?', S.hashPassword(password(b.password)), u.id);
  await run("DELETE FROM sessions WHERE user_id=? AND role='user' AND token<>?", u.id, S.sha(cookie(req, 'sid')));
  return { message: 'Password changed' };
});
// Binance has no open end-user "connect" API, so users link their own BTC deposit address.
route('POST /api/binance', async (req, res, b) => {
  const u = await auth(req, 'user'); limit('bn:' + u.id, 8, 900000);
  const a = str(b.address, 'Address', 26, 90);
  if (!/^(bc1[a-z0-9]{25,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(a)) fail('Enter a Bitcoin (BTC network) deposit address');
  if (!S.checkPassword(b.password, u.password)) fail('Password is wrong');
  await check2fa(u, b.otp);
  await run('UPDATE users SET binance_enc=?, binance_changed=? WHERE id=?', S.encrypt(a), Date.now(), u.id);
  await D.notify(u.id, 'Your Binance withdrawal address was updated.');
  return { message: 'Binance address linked' };
});
route('POST /api/support', async (req, res, b) => {
  const u = await auth(req, 'user'); limit('sup:' + u.id, 10, 3600000);
  await run('INSERT INTO tickets(user_id,subject,message,created) VALUES(?,?,?,?)', u.id, str(b.subject, 'Subject', 3, 100), str(b.message, 'Message', 5, 2000), Date.now());
  return { message: 'Ticket sent' };
});

route('POST /api/withdraw', async (req, res, b) => {
  const u = await auth(req, 'user'); limit('wd:' + u.id, 10, 600000);
  const idem = str(b.idempotencyKey, 'Request key', 16, 64);
  const prior = await get('SELECT * FROM withdrawals WHERE user_id=? AND idem=?', u.id, idem);
  if (prior) return view(prior);
  await expireUnconfirmed();
  if (await D.setting('withdrawals_paused') === '1') fail('Withdrawals are temporarily paused');
  eligibility(u);
  const method = ['mpesa', 'paypal', 'binance'].includes(b.method) ? b.method : fail('Choose a method');
  if (!pay.configured[method]()) fail('This payment method is not configured yet', 503);
  const q = await market.quote(); if (!q) fail('Live prices are unavailable, so withdrawals are on hold', 503);
  const value = Number(b.amount); if (!(value > 0 && value < 1e9)) fail('Enter a valid amount');
  let dest, amount, currency, sats, usd, feeKes = 0;
  if (method === 'mpesa') {
    // Paid only to the verified phone number on the account, never to a number typed at withdrawal time.
    dest = M.safaricomNumber(S.decrypt(u.phone_enc)) || fail('Your registered number is not a Safaricom format number (07, 01 or 254)');
    const gross = Math.floor(b.currency === 'USD' ? value * q.usdKes : value);
    feeKes = M.feeFor(gross, M.parseBands(await D.setting('mpesa_fees')));
    currency = 'KES'; amount = gross - feeKes; usd = gross / q.usdKes; sats = Math.ceil(usd / q.btcUsd * 1e8);
    const lo = Number(await D.setting('mpesa_min_kes')), hi = Number(await D.setting('mpesa_max_kes'));
    if (amount < lo || amount > hi) fail(`M-Pesa amount after charges must be KES ${lo} to ${hi}`);
  } else if (method === 'paypal') {
    dest = emailNorm(b.destination); currency = 'USD'; amount = usd = Math.floor(value * 100 + 1e-7) / 100; sats = Math.ceil(usd / q.btcUsd * 1e8);
  } else {
    dest = u.binance_enc ? S.decrypt(u.binance_enc) : fail('Link your Binance address first');
    sats = Math.round(value * 1e8); currency = 'BTC'; amount = sats / 1e8; usd = amount * q.btcUsd;
  }
  const min = Number(await D.setting('min_withdrawal_usd'));
  if (usd < min - 0.01) fail(`Minimum withdrawal is $${min}`);
  const id = await tx(async () => {
    const again = await get('SELECT id FROM withdrawals WHERE user_id=? AND idem=?', u.id, idem); if (again) return again.id;
    if (await get(`SELECT 1 FROM withdrawals WHERE user_id=? AND status IN ${OPEN}`, u.id)) fail('You already have a withdrawal in progress', 409);
    const spent = (await all("SELECT * FROM withdrawals WHERE user_id=? AND created>? AND status NOT IN ('failed','rejected')", u.id, Date.now() - 86400000)).reduce((s, w) => s + w.sats / 1e8 * w.btc_usd, 0);
    if (spent + usd > Number(await D.setting('daily_limit_usd'))) fail('Daily withdrawal limit reached');
    if (sats > await D.balance(u.id)) fail('Insufficient verified balance. Simulated rewards cannot be withdrawn.');
    const now = Date.now();
    const wref = `BMM-${new Date(now).toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const flags = await riskFlags(u, { method, usd, destHash: S.lookup(dest) });
    const r = await get("INSERT INTO withdrawals(user_id,idem,method,dest_enc,dest_hash,sats,amount,currency,btc_usd,usd_kes,status,created,updated,wref,confirm_status,auth_method,risk,fee_kes) VALUES(?,?,?,?,?,?,?,?,?,?,'pending_verification',?,?,?,'not_sent',?,?,?) RETURNING id",
      u.id, idem, method, S.encrypt(dest), S.lookup(dest), sats, amount, currency, q.btcUsd, q.usdKes, now, now, wref, u.totp_enc ? '2fa' : 'otp', flags.join('; '), feeKes);
    const wid = r.id;
    await D.post(u.id, 'hold', -sats, `hold:${wid}`);
    await history(wid, 'pending_verification', 'user', 'Funds held');
    if (flags.includes('destination used by another account')) await D.flag(u.id, 'high', 'shared_destination', `${wref} pays a destination used by another account`);
    return wid;
  });
  const w = await getW(id);
  // Without an authenticator app, a one-time code tied to this exact request is sent.
  if (!u.totp_enc) await sendCode(u, 'wd_' + id, b.channel);
  return view(w);
});
const ownPending = async (u, id) => { await expireUnconfirmed(); const w = await get("SELECT * FROM withdrawals WHERE id=? AND user_id=?", Number(id), u.id); if (!w || w.status !== 'pending_verification') fail('This request is no longer awaiting confirmation', 409); return w; };
route('POST /api/withdraw/confirm', async (req, res, b) => {
  const u = await auth(req, 'user'); limit('wdc:' + u.id, 8, 600000);
  const w = await ownPending(u, b.id);
  eligibility(u);
  if (await D.setting('withdrawals_paused') === '1') fail('Withdrawals are temporarily paused');
  if (u.totp_enc) await check2fa(u, b.otp); else await useCode(u.id, 'wd_' + w.id, b.otp);
  if (await D.balance(u.id) < 0 || !(await D.verifyLedger()).ok) fail('Balance check failed. Contact support.');
  await move(w.id, 'under_review', 'user', { note: `Confirmed by ${u.totp_enc ? '2FA' : 'one-time code'}; backend checks passed` });
  // Optional: unflagged M-Pesa requests go straight to Safaricom. Flagged ones always wait for review.
  if (w.method === 'mpesa' && await D.setting('mpesa_auto_send') === '1' && !w.risk && pay.configured.mpesa()) await dispatch(w.id, 'system');
  return view(await getW(w.id));
});
route('POST /api/withdraw/cancel', async (req, res, b) => {
  const u = await auth(req, 'user');
  const w = await ownPending(u, b.id);
  await move(w.id, 'cancelled', 'user', { note: 'Cancelled by user' });
  return view(await getW(w.id));
});

// --- Genuine mining backend: the ONLY way real balance is created. ---
route('POST /api/mining/payout', async (req, res, b, ip, raw) => {
  const secret = process.env.MINING_WEBHOOK_SECRET;
  if (!secret || secret.length < 32) fail('Mining backend not configured', 503);
  const ts = Number(req.headers['x-timestamp']);
  const expected = crypto.createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex');
  if (!(Math.abs(Date.now() - ts) < 300000) || !S.safeEqual(expected, req.headers['x-signature'] || '')) { await D.flag(null, 'high', 'bad_payout_signature', ip); fail('Bad signature', 401); }
  const u = await get('SELECT id FROM users WHERE email=?', emailNorm(b.email)) || fail('Unknown user', 404);
  const ref = `payout:${str(b.payoutId, 'payoutId', 8, 100)}`;
  if (!Number.isSafeInteger(b.sats) || b.sats <= 0 || b.sats > 1e8) fail('sats must be 1 to 100000000');
  return await tx(async () => {
    if (await get('SELECT 1 FROM ledger WHERE ref=?', ref)) return { duplicate: true };
    await D.post(u.id, 'mining_payout', b.sats, ref);
    await D.notify(u.id, `Verified mining payout received: ${(b.sats / 1e8).toFixed(8)} BTC`);
    return { credited: b.sats };
  });
});
route('POST /api/callbacks/b2c', async (req, res, b, ip, raw, parts) => {
  const [token, id, kind] = parts;
  if (!process.env.MPESA_CALLBACK_TOKEN || !S.safeEqual(token, process.env.MPESA_CALLBACK_TOKEN)) { await D.flag(null, 'high', 'callback_bad_token', ip); fail('Not found', 404); }
  const allowed = (process.env.MPESA_CALLBACK_IPS || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (allowed.length && !allowed.includes(ip.replace('::ffff:', ''))) { await D.flag(null, 'high', 'callback_ip_refused', ip); fail('Not found', 404); }
  const ack = { ResultCode: 0, ResultDesc: 'Accepted' };
  if (String(id).startsWith('s')) { await adminSendCallback(Number(String(id).slice(1)), String(kind), b.Result, ip, raw); return ack; }
  const w = await get("SELECT * FROM withdrawals WHERE id=? AND method='mpesa'", Number(id));
  if (!w) return ack;
  await run('INSERT INTO callback_log(withdrawal_id,kind,ip,body,created) VALUES(?,?,?,?,?)', w.id, String(kind).slice(0, 20), ip, raw, Date.now());
  const r = b.Result, p = M.params(r);
  const mismatch = () => D.flag(w.user_id, 'high', 'confirmation_mismatch', `${w.wref}: ${kind} callback does not match`);
  const settle = async (paid, receipt, desc) => {
    const note = String(desc || '').slice(0, 200);
    if (await move(w.id, paid ? 'successful' : 'failed', 'provider', { confirmRef: receipt, confirmStatus: paid ? 'confirmed' : 'provider_failed', note })) return;
    const now = await getW(w.id);
    if (paid && now.status !== 'successful') await D.flag(w.user_id, 'high', 'paid_after_close', `${w.wref} was ${now.status} but M-Pesa reports payment ${receipt}`);
  };
  if (kind === 'timeout') await move(w.id, 'timed_out', 'system', { confirmStatus: 'unclear', note: 'Daraja queue timeout' });
  else if (kind === 'result' && r) {
    const same = r.OriginatorConversationID === w.wref || (w.reference && r.ConversationID === w.reference);
    if (Number(r.ResultCode) !== 0) { if (same) await settle(false, r.TransactionID, r.ResultDesc); else await mismatch(); }
    else {
      const receipt = p.TransactionReceipt || r.TransactionID;
      if (!same || !receipt || Number(p.TransactionAmount) !== w.amount) await mismatch();
      else {
        if (p.B2CUtilityAccountAvailableFunds != null) await run("UPDATE settings SET value=? WHERE key='mpesa_float'", String(p.B2CUtilityAccountAvailableFunds));
        await settle(true, receipt, r.ResultDesc);
      }
    }
  } else if (kind === 'status' && r && Number(r.ResultCode) === 0) {
    // A failed *query* says nothing about the payment, so only ResultCode 0 is acted on.
    if (p.OriginatorConversationID !== w.wref && !(w.reference && p.ConversationID === w.reference)) await mismatch();
    else if (p.TransactionStatus === 'Completed') { if (p.ReceiptNo && Math.abs(Number(p.Amount)) === w.amount) await settle(true, p.ReceiptNo, 'Confirmed by status query'); else await mismatch(); }
    else if (['Failed', 'Cancelled', 'Expired'].includes(p.TransactionStatus)) await settle(false, p.ReceiptNo, 'Status query: ' + p.TransactionStatus);
  }
  return ack;
});

// --- Admin ---
let adminLast = 0;
route('POST /api/admin/login', async (req, res, b, ip) => {
  limit('admin:' + ip, 8, 900000);
  const { ADMIN_EMAIL: e, ADMIN_PASSWORD: p, ADMIN_TOTP_SECRET: t } = process.env;
  if (!e || !p || p.length < 12) fail('Set ADMIN_EMAIL and a 12+ character ADMIN_PASSWORD in .env', 503);
  if (!(S.safeEqual(String(b.email).toLowerCase(), e.toLowerCase()) & S.safeEqual(b.password, p))) { await D.flag(null, 'high', 'failed_admin_login', ip); fail('Wrong credentials', 401); }
  if (t) { const step = S.totpStep(t, b.otp, adminLast); if (!step) fail('Enter a current 2FA code', 401); adminLast = step; }
  await startSession(res, 0, 'admin');
  return { ok: true };
});

// The admin's motor is the same simulation users get (user_id 0). It never creates a balance.
route('POST /api/admin/motor', async (req, res, b) => {
  await auth(req, 'admin');
  if (b.action === 'start') await run('INSERT INTO sim_sessions(user_id,started) VALUES(0,?) ON CONFLICT DO NOTHING', Date.now());
  else if (b.action === 'stop') await run('UPDATE sim_sessions SET stopped=? WHERE user_id=0 AND stopped IS NULL', Date.now());
  else fail('Unknown action');
  return await simStats(0);
});

// --- Admin's direct M-Pesa send, from the business account. Unrelated to the motor and to user balances. ---
const getSend = (id) => get('SELECT * FROM admin_sends WHERE id=?', id);
const sendView = (s) => ({ id: s.id, wref: s.wref, destination: mask(S.decrypt(s.dest_enc)), amount: s.amount, status: s.status, receipt: s.receipt, note: s.note, created: s.created });
// Only an open payment (processing or unclear) can change: successful and failed are final.
const moveSend = async (id, status, { receipt = null, note = null } = {}) => (await run(
  "UPDATE admin_sends SET status=?, receipt=COALESCE(?,receipt), note=COALESCE(?,note), updated=? WHERE id=? AND status IN ('processing','unclear')", status, receipt, note, Date.now(), id)).changes;
async function adminSendCallback(id, kind, r, ip, raw) {
  const s = await getSend(id);
  if (!s) return;
  // callback_log is shared with user withdrawals: a negative id marks an admin send.
  await run('INSERT INTO callback_log(withdrawal_id,kind,ip,body,created) VALUES(?,?,?,?,?)', -s.id, kind.slice(0, 20), ip, raw, Date.now());
  if (kind === 'timeout') return await moveSend(s.id, 'unclear', { note: 'Daraja queue timeout' });
  if (!r) return;
  const p = M.params(r), same = (x) => x.OriginatorConversationID === s.wref || (s.reference && x.ConversationID === s.reference);
  const mismatch = () => D.flag(null, 'high', 'confirmation_mismatch', `${s.wref}: ${kind} callback does not match`);
  const settle = async (paid, receipt, desc) => {
    if (!await moveSend(s.id, paid ? 'successful' : 'failed', { receipt: paid ? receipt : null, note: String(desc || '').slice(0, 200) }) && paid && (await getSend(s.id)).status !== 'successful')
      await D.flag(null, 'high', 'paid_after_close', `${s.wref} was closed but M-Pesa reports payment ${receipt}`);
  };
  if (kind === 'result') {
    const receipt = p.TransactionReceipt || r.TransactionID;
    if (!same(r) || (Number(r.ResultCode) === 0 && (!receipt || Number(p.TransactionAmount) !== s.amount))) await mismatch();
    else await settle(Number(r.ResultCode) === 0, receipt, r.ResultDesc);
  } else if (kind === 'status' && Number(r.ResultCode) === 0) {
    if (!same(p)) await mismatch();
    else if (p.TransactionStatus === 'Completed') { if (p.ReceiptNo && Math.abs(Number(p.Amount)) === s.amount) await settle(true, p.ReceiptNo, 'Confirmed by status query'); else await mismatch(); }
    else if (['Failed', 'Cancelled', 'Expired'].includes(p.TransactionStatus)) await settle(false, null, 'Status query: ' + p.TransactionStatus);
  }
}
route('POST /api/admin/send', async (req, res, b, ip) => {
  await auth(req, 'admin'); limit('asend:' + ip, 8, 900000);
  const idem = str(b.idempotencyKey, 'Request key', 16, 64);
  const prior = await get('SELECT * FROM admin_sends WHERE idem=?', idem);
  if (prior) return sendView(prior);
  const secret = process.env.ADMIN_TOTP_SECRET;
  if (!secret) fail('Set ADMIN_TOTP_SECRET (2FA) before sending money', 503);
  if (await D.setting('withdrawals_paused') === '1') fail('Withdrawals are paused');
  if (!pay.configured.mpesa()) fail('M-Pesa is not configured yet', 503);
  const dest = M.safaricomNumber(b.phone) || fail('Enter a Safaricom number (07, 01 or 254)');
  const amount = Number(b.amount), lo = Number(await D.setting('mpesa_min_kes')), hi = Number(await D.setting('mpesa_max_kes'));
  if (!Number.isInteger(amount) || amount < lo || amount > hi) fail(`Amount must be whole shillings, KES ${lo} to ${hi}`);
  const step = S.totpStep(secret, b.otp, adminLast);
  if (!step) fail('Enter a new 2FA code (each code works once)');
  adminLast = step;
  const wref = `ADM-${crypto.randomBytes(8).toString('hex').toUpperCase()}`, now = Date.now();
  // Recorded before calling Safaricom, so a double click cannot pay twice and nothing is sent unrecorded.
  const row = await get("INSERT INTO admin_sends(idem,wref,dest_enc,amount,status,created,updated) VALUES(?,?,?,?,'processing',?,?) ON CONFLICT DO NOTHING RETURNING id", idem, wref, S.encrypt(dest), amount, now, now);
  if (!row) return sendView(await get('SELECT * FROM admin_sends WHERE idem=?', idem));
  await D.flag(null, 'info', 'admin_send', `${wref} KES ${amount} to ${mask(dest)} from ${ip}`);
  let r;
  try { r = await pay.send.mpesa({ id: 's' + row.id, wref, dest, amount }); }
  catch (e) { r = { status: e.notSent ? 'failed' : 'unknown', note: e.message }; }
  if (r.status === 'failed') await moveSend(row.id, 'failed', { note: r.note });
  else if (r.status === 'unknown') await moveSend(row.id, 'unclear', { note: r.note });
  else await run('UPDATE admin_sends SET reference=? WHERE id=?', r.reference ?? null, row.id);
  return sendView(await getSend(row.id));
});
route('POST /api/admin/send/check', async (req, res, b) => {
  await auth(req, 'admin');
  const s = await getSend(Number(b.id)) || fail('Not found', 404);
  if (!['processing', 'unclear'].includes(s.status)) fail('Nothing to check');
  if (!await M.queryStatus({ id: 's' + s.id, wref: s.wref })) fail('Safaricom did not accept the status query. Try again later.', 502);
  return { ok: true };
});
route('GET /api/admin/data', async (req) => {
  await auth(req, 'admin');
  const sum = async (type) => (await get('SELECT COALESCE(SUM(sats),0) s FROM ledger WHERE type=?', type)).s;
  return {
    totals: { users: (await get('SELECT COUNT(*) n FROM users')).n, activeMotors: (await get('SELECT COUNT(*) n FROM sim_sessions WHERE stopped IS NULL')).n, verifiedPayoutSats: await sum('mining_payout'), liabilitySats: (await get('SELECT COALESCE(SUM(sats),0) s FROM ledger')).s,
      paidSats: (await get("SELECT COALESCE(SUM(sats),0) s FROM withdrawals WHERE status='successful'")).s, heldSats: (await get(`SELECT COALESCE(SUM(sats),0) s FROM withdrawals WHERE status IN ${OPEN}`)).s },
    integrity: await D.verifyLedger(),
    users: await Promise.all((await all('SELECT * FROM users ORDER BY id DESC LIMIT 500')).map(async (u) => ({ id: u.id, name: u.name, email: u.email, status: u.status, kyc: u.kyc_status, kycData: u.kyc_status === 'pending' ? JSON.parse(S.decrypt(u.kyc_enc)) : null, verified: !!u.verified, sim: await simStats(u.id), realSats: await D.balance(u.id) }))),
    withdrawals: await Promise.all((await all('SELECT w.*, u.email, u.name, u.email_verified, u.phone_verified, u.kyc_status FROM withdrawals w JOIN users u ON u.id=w.user_id ORDER BY w.id DESC')).map(async (w) => ({ ...view(w), email: w.email, name: w.name,
      emailVerified: !!w.email_verified, phoneVerified: !!w.phone_verified, kyc: w.kyc_status, authMethod: w.auth_method, risk: w.risk,
      history: await all('SELECT status, actor, note, created FROM withdrawal_history WHERE withdrawal_id=? ORDER BY id', w.id) }))),
    ledger: await all('SELECT id,user_id,type,sats,ref,created FROM ledger ORDER BY id DESC LIMIT 500'),
    events: await all('SELECT * FROM events ORDER BY id DESC LIMIT 200'),
    tickets: await all('SELECT t.*, u.email FROM tickets t JOIN users u ON u.id=t.user_id ORDER BY t.id DESC LIMIT 200'),
    motor: await simStats(0),
    sends: (await all('SELECT * FROM admin_sends ORDER BY id DESC LIMIT 100')).map(sendView),
    sendReady: { mpesa: pay.configured.mpesa(), twoFactor: !!process.env.ADMIN_TOTP_SECRET },
    settings: Object.fromEntries((await all('SELECT * FROM settings')).map((s) => [s.key, s.value])),
  };
});
route('POST /api/admin/user', async (req, res, b) => {
  await auth(req, 'admin');
  const id = Number(b.id);
  if (b.action === 'suspend') { await run("UPDATE users SET status='suspended' WHERE id=?", id); await run("DELETE FROM sessions WHERE user_id=? AND role='user'", id); }
  else if (b.action === 'activate') await run("UPDATE users SET status='active' WHERE id=?", id);
  else if (b.action === 'kyc_approve' || b.action === 'kyc_reject') {
    const s = b.action === 'kyc_approve' ? 'approved' : 'rejected';
    if ((await run("UPDATE users SET kyc_status=? WHERE id=? AND kyc_status='pending'", s, id)).changes) await D.notify(id, `Your identity verification was ${s}.`);
  } else fail('Unknown action');
  await D.flag(id, 'info', 'admin_action', b.action);
  return { ok: true };
});
route('POST /api/admin/withdrawal', async (req, res, b) => {
  await auth(req, 'admin');
  const id = Number(b.id);
  const w = await getW(id) || fail('Not found', 404);
  await D.flag(w.user_id, 'info', 'admin_action', `${b.action} ${w.wref}`);
  if (b.action === 'reject') {
    if (!['pending_verification', 'under_review'].includes(w.status)) fail('This request can no longer be rejected', 409);
    await move(id, 'rejected', 'admin', { note: str(b.note, 'Reason', 3, 200) });
  } else if (b.action === 'approve') {
    const u = await get('SELECT * FROM users WHERE id=?', w.user_id);
    eligibility(u);
    if (await D.setting('withdrawals_paused') === '1') fail('Withdrawals are paused');
    if (!(await D.verifyLedger()).ok) fail('Ledger integrity check failed: payouts blocked');
    await dispatch(id, 'admin');
  } else if (b.action === 'refresh') {
    if (w.method === 'mpesa') {
      if (!['processing', 'timed_out'].includes(w.status)) fail('Nothing to check');
      if (!await askSafaricom(w)) fail('Safaricom did not accept the status query. Try again later.', 502);
    } else {
      if (!pay.check[w.method] || w.status !== 'processing') fail('Nothing to check');
      await refresh(w);
    }
  } else if (b.action === 'mark_failed') {
    // There is deliberately no "mark successful": only the provider can do that.
    if (!['processing', 'timed_out'].includes(w.status)) fail('Only an unconfirmed payout can be closed as failed');
    const evidence = str(b.note, 'Provider evidence', 5, 200);
    await move(id, 'failed', 'admin', { note: 'Manual: ' + evidence, confirmStatus: 'admin_closed' });
    await D.flag(w.user_id, 'high', 'manual_refund', `${w.wref}: ${evidence}`);
  } else fail('Unknown action');
  return view(await getW(id));
});
route('POST /api/admin/settings', async (req, res, b) => {
  await auth(req, 'admin');
  for (const k of ['min_withdrawal_usd', 'daily_limit_usd']) if (b[k] !== undefined) { if (!(Number(b[k]) > 0)) fail('Limits must be positive'); await run('UPDATE settings SET value=? WHERE key=?', String(Number(b[k])), k); }
  for (const k of ['mpesa_min_kes', 'mpesa_max_kes']) if (b[k] !== undefined) { if (!(Number.isInteger(Number(b[k])) && Number(b[k]) > 0)) fail('M-Pesa limits must be whole shillings'); await run('UPDATE settings SET value=? WHERE key=?', String(Number(b[k])), k); }
  if (b.mpesa_fees !== undefined) { try { M.parseBands(b.mpesa_fees); } catch (e) { fail(e.message); } await run("UPDATE settings SET value=? WHERE key='mpesa_fees'", String(b.mpesa_fees).slice(0, 500)); }
  if (b.mpesa_auto_send !== undefined) await run("UPDATE settings SET value=? WHERE key='mpesa_auto_send'", b.mpesa_auto_send ? '1' : '0');
  await D.flag(null, 'info', 'admin_settings', JSON.stringify(b).slice(0, 300));
  if (b.withdrawals_paused !== undefined) await run("UPDATE settings SET value=? WHERE key='withdrawals_paused'", b.withdrawals_paused ? '1' : '0');
  return { ok: true };
});
route('POST /api/admin/reply', async (req, res, b) => {
  await auth(req, 'admin');
  const t = await get('SELECT * FROM tickets WHERE id=?', Number(b.id)) || fail('Not found', 404);
  await run('UPDATE tickets SET reply=? WHERE id=?', str(b.reply, 'Reply', 2, 2000), t.id);
  await D.notify(t.user_id, 'Support replied to your ticket.');
  return { ok: true };
});
const cell = (v) => { let s = String(v ?? ''); if (/^[=+@-]/.test(s) && isNaN(Number(s))) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
const csv = (res, name, rows) => { res.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': `attachment; filename="${name}"` }); res.end(rows.map((r) => r.map(cell).join(',')).join('\n')); };
route('GET /api/admin/mpesa-report', async (req, res) => {
  await auth(req, 'admin');
  csv(res, 'mpesa-withdrawals.csv', [['reference', 'date', 'user', 'phone', 'usd', 'charge_kes', 'sent_kes', 'receipt', 'status', 'note'],
    ...(await all("SELECT w.*, u.email FROM withdrawals w JOIN users u ON u.id=w.user_id WHERE w.method='mpesa' ORDER BY w.id")).map((w) => { const v = view(w); return [v.wref, new Date(v.created).toISOString(), w.email, v.destination, v.usd.toFixed(2), v.feeKes, v.amount, v.receipt, v.status, v.note]; })]);
});
route('GET /api/admin/report', async (req, res) => {
  await auth(req, 'admin');
  const rows = [['date', 'entry', 'user_id', 'type', 'btc', 'reference', 'hash'], ...(await all('SELECT * FROM ledger ORDER BY id')).map((l) => [new Date(l.created).toISOString(), l.id, l.user_id, l.type, (l.sats / 1e8).toFixed(8), l.ref, l.hash])];
  csv(res, 'financial-report.csv', rows);
});

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const handle = async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:");
  if (S.prod) res.setHeader('strict-transport-security', 'max-age=31536000');
  try {
    const url = new URL(req.url, 'http://x');
    // Behind your own HTTPS proxy set TRUST_PROXY=1; the last forwarded address is the one the proxy saw.
    const ip = process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',').pop().trim() : req.socket.remoteAddress;
    if (url.pathname.startsWith('/api/')) {
      res.setHeader('cache-control', 'no-store');
      let parts = [], p = url.pathname;
      if (p.startsWith('/api/callbacks/b2c/')) { parts = p.split('/').slice(4); p = '/api/callbacks/b2c'; }
      const handler = R[`${req.method} ${p}`] || fail('Not found', 404);
      let raw = '', body = {};
      if (req.method === 'POST') {
        // JSON only: blocks cross-site form posts.
        if (!String(req.headers['content-type']).startsWith('application/json')) fail('JSON required', 415);
        for await (const chunk of req) { raw += chunk; if (raw.length > 20000) fail('Too large', 413); }
        try { body = JSON.parse(raw || '{}') || {}; } catch { fail('Invalid JSON'); }
      }
      const out = await handler(req, res, body, ip, raw, parts);
      if (!res.writableEnded) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out)); }
      return;
    }
    const name = url.pathname === '/' ? 'index.html' : url.pathname === '/admin' ? 'admin.html' : path.basename(url.pathname);
    const file = path.join(__dirname, 'public', name);
    if (!types[path.extname(name)] || !fs.existsSync(file)) fail('Not found', 404);
    res.writeHead(200, { 'content-type': types[path.extname(name)] });
    res.end(fs.readFileSync(file));
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) res.writeHead(e.status || 500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.status ? e.message : 'Something went wrong' }));
  }
};
const { TLS_CERT, TLS_KEY } = process.env;
const server = TLS_CERT && TLS_KEY ? require('node:https').createServer({ cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) }, handle) : http.createServer(handle);
(async () => {
  await D.init();
  if (S.prod && await get("SELECT 1 FROM ledger WHERE ref LIKE 'payout:SANDBOX-%'")) throw new Error('This database holds sandbox test balances. Use a fresh database for production.');
  // A restart while sending leaves the outcome unknown: keep funds held, never resend.
  for (const w of await all("SELECT id FROM withdrawals WHERE status='approved'")) await move(w.id, 'processing', 'system', { confirmStatus: 'unclear' });
  setInterval(() => poll().catch((e) => console.error(e)), Number(process.env.POLL_MS || 30000)).unref();
  setInterval(() => run('DELETE FROM sessions WHERE expires<?', Date.now()).catch((e) => console.error(e)), 3600000).unref();
  server.listen(Number(process.env.PORT || 3000), () => console.log(`Bitcoin Motor Miner on http://localhost:${server.address().port}  (admin: /admin)`));
})().catch((e) => { console.error(e); process.exit(1); });
