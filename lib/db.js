const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { sha } = require('./security');

const file = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'bmm.db');
fs.mkdirSync(path.dirname(file), { recursive: true });
const db = new DatabaseSync(file);
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, phone_enc TEXT NOT NULL, phone_hash TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL, verified INTEGER DEFAULT 0, status TEXT DEFAULT 'active', kyc_status TEXT DEFAULT 'none', kyc_enc TEXT,
  totp_enc TEXT, totp_pending TEXT, totp_last INTEGER DEFAULT 0, binance_enc TEXT, ref_code TEXT UNIQUE NOT NULL, referred_by INTEGER, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER, role TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS codes(user_id INTEGER, purpose TEXT, hash TEXT, expires INTEGER, tries INTEGER DEFAULT 0, PRIMARY KEY(user_id,purpose));
-- Legacy demo sessions retained for existing databases; they are not mining or balance data.
CREATE TABLE IF NOT EXISTS sim_sessions(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, started INTEGER NOT NULL, stopped INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS one_motor ON sim_sessions(user_id) WHERE stopped IS NULL;
-- Real money. Append only, hash chained.
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, type TEXT NOT NULL, sats INTEGER NOT NULL, ref TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger BEGIN SELECT RAISE(ABORT,'ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger BEGIN SELECT RAISE(ABORT,'ledger is append-only'); END;
CREATE TABLE IF NOT EXISTS withdrawals(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, idem TEXT NOT NULL, method TEXT NOT NULL, dest_enc TEXT NOT NULL, dest_hash TEXT NOT NULL,
  sats INTEGER NOT NULL, amount REAL NOT NULL, currency TEXT NOT NULL, btc_usd REAL NOT NULL, usd_kes REAL NOT NULL, status TEXT NOT NULL, reference TEXT, note TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE(user_id,idem));
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY, user_id INTEGER, message TEXT, seen INTEGER DEFAULT 0, created INTEGER);
CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY, user_id INTEGER, subject TEXT, message TEXT, reply TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, user_id INTEGER, severity TEXT, kind TEXT, detail TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
INSERT OR IGNORE INTO settings VALUES('min_withdrawal_usd','5'),('daily_limit_usd','1000'),('withdrawals_paused','0');
`);
// Columns added by the withdrawal verification module (safe to run on an existing database).
for (const [t, c] of [['users', 'email_verified INTEGER DEFAULT 0'], ['users', 'phone_verified INTEGER DEFAULT 0'], ['users', 'binance_changed INTEGER DEFAULT 0'],
  ['withdrawals', 'wref TEXT'], ['withdrawals', 'confirm_status TEXT'], ['withdrawals', 'confirm_ref TEXT'], ['withdrawals', 'confirmed_at INTEGER'], ['withdrawals', 'auth_method TEXT'], ['withdrawals', 'risk TEXT'], ['withdrawals', 'fee_kes INTEGER DEFAULT 0'], ['withdrawals', 'queried_at INTEGER DEFAULT 0']])
  if (!db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c.split(' ')[0])) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c}`);
db.exec(`
UPDATE withdrawals SET wref='BMM-LEGACY-'||id WHERE wref IS NULL;
UPDATE withdrawals SET status='under_review' WHERE status='pending';
UPDATE withdrawals SET status='successful' WHERE status='completed';
UPDATE withdrawals SET status='processing' WHERE status='unknown';
CREATE UNIQUE INDEX IF NOT EXISTS wd_ref ON withdrawals(wref);
INSERT OR IGNORE INTO settings VALUES('mpesa_min_kes','10'),('mpesa_max_kes','150000'),('mpesa_fees',''),('mpesa_auto_send','0'),('mpesa_float','');
CREATE TABLE IF NOT EXISTS callback_log(id INTEGER PRIMARY KEY, withdrawal_id INTEGER, kind TEXT NOT NULL, ip TEXT, body TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS callback_no_update BEFORE UPDATE ON callback_log BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS callback_no_delete BEFORE DELETE ON callback_log BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;
CREATE TABLE IF NOT EXISTS withdrawal_history(id INTEGER PRIMARY KEY, withdrawal_id INTEGER NOT NULL, status TEXT NOT NULL, actor TEXT NOT NULL, note TEXT, created INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS history_no_update BEFORE UPDATE ON withdrawal_history BEGIN SELECT RAISE(ABORT,'history is append-only'); END;
CREATE TRIGGER IF NOT EXISTS history_no_delete BEFORE DELETE ON withdrawal_history BEGIN SELECT RAISE(ABORT,'history is append-only'); END;
`);
const get = (sql, ...a) => db.prepare(sql).get(...a);
const all = (sql, ...a) => db.prepare(sql).all(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
const balance = (uid) => get('SELECT COALESCE(SUM(sats),0) s FROM ledger WHERE user_id=?', uid).s;
const rowHash = (r) => sha([r.prev, r.user_id, r.type, r.sats, r.ref, r.created].join('|'));
function post(user_id, type, sats, ref) {
  if (!Number.isSafeInteger(sats) || sats === 0) throw new Error('bad ledger amount');
  if (balance(user_id) + sats < 0) throw new Error('insufficient verified balance');
  const r = { user_id, type, sats, ref, created: Date.now(), prev: get('SELECT hash FROM ledger ORDER BY id DESC LIMIT 1')?.hash || 'genesis' };
  run('INSERT INTO ledger(user_id,type,sats,ref,created,prev,hash) VALUES(?,?,?,?,?,?,?)', user_id, type, sats, ref, r.created, r.prev, rowHash(r));
}
function verifyLedger() {
  let prev = 'genesis', n = 0;
  for (const r of all('SELECT * FROM ledger ORDER BY id')) { if (r.prev !== prev || r.hash !== rowHash(r)) return { ok: false, brokenAt: r.id }; prev = r.hash; n++; }
  return { ok: true, entries: n };
}
const notify = (uid, message) => run('INSERT INTO notifications(user_id,message,created) VALUES(?,?,?)', uid, message, Date.now());
const flag = (uid, severity, kind, detail) => run('INSERT INTO events(user_id,severity,kind,detail,created) VALUES(?,?,?,?,?)', uid, severity, kind, detail, Date.now());
const setting = (k) => get('SELECT value FROM settings WHERE key=?', k).value;
module.exports = { db, get, all, run, tx, post, balance, verifyLedger, notify, flag, setting };
