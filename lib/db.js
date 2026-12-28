const { AsyncLocalStorage } = require('node:async_hooks');
const fs = require('node:fs');
const path = require('node:path');
const { Pool, types } = require('pg');
const { sha } = require('./security');
const importSqlite = require('./import-sqlite');

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to a PostgreSQL connection string');
// BIGINT, and the NUMERIC that SUM() of a BIGINT returns, arrive as strings by default.
// Every value here is within the safe integer range (all bitcoin is about 2.1e15 sats).
types.setTypeParser(20, Number);
types.setTypeParser(1700, Number);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
pool.on('error', (e) => console.error('postgres:', e.message));

const current = new AsyncLocalStorage(); // the connection of the transaction in progress, if any
// SQL is written with ? placeholders; Postgres wants $1, $2, ...
const query = (sql, args) => { let i = 0; return (current.getStore() || pool).query(sql.replace(/\?/g, () => `$${++i}`), args); };
const get = async (sql, ...a) => (await query(sql, a)).rows[0];
const all = async (sql, ...a) => (await query(sql, a)).rows;
const run = async (sql, ...a) => ({ changes: (await query(sql, a)).rowCount });

// Transactions run one at a time (advisory lock), so balance checks and the ledger chain cannot race.
const LOCK = 727001;
async function tx(fn) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    const r = await current.run(client, fn);
    await client.query('COMMIT');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch((x) => { broken = x; });
    throw e;
  } finally { client.release(broken); }
}

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
// Creates the tables and, once, copies over an existing SQLite database. All or nothing.
const init = () => tx(async () => {
  const client = current.getStore();
  await client.query(schema);
  await importSqlite(client, process.env.DB_FILE || path.join(__dirname, '..', 'data', 'bmm.db'));
  await client.query(`INSERT INTO settings VALUES('min_withdrawal_usd','5'),('daily_limit_usd','1000'),('withdrawals_paused','0'),
    ('mpesa_min_kes','10'),('mpesa_max_kes','150000'),('mpesa_fees',''),('mpesa_auto_send','0'),('mpesa_float','') ON CONFLICT DO NOTHING`);
});

const balance = async (uid) => (await get('SELECT COALESCE(SUM(sats),0) s FROM ledger WHERE user_id=?', uid)).s;
const rowHash = (r) => sha([r.prev, r.user_id, r.type, r.sats, r.ref, r.created].join('|'));
// Only call inside tx().
async function post(user_id, type, sats, ref) {
  if (!current.getStore()) throw new Error('ledger writes need a transaction');
  if (!Number.isSafeInteger(sats) || sats === 0) throw new Error('bad ledger amount');
  if (await balance(user_id) + sats < 0) throw new Error('insufficient verified balance');
  const r = { user_id, type, sats, ref, created: Date.now(), prev: (await get('SELECT hash FROM ledger ORDER BY id DESC LIMIT 1'))?.hash || 'genesis' };
  await run('INSERT INTO ledger(user_id,type,sats,ref,created,prev,hash) VALUES(?,?,?,?,?,?,?)', user_id, type, sats, ref, r.created, r.prev, rowHash(r));
}
async function verifyLedger() {
  let prev = 'genesis', n = 0;
  for (const r of await all('SELECT * FROM ledger ORDER BY id')) { if (r.prev !== prev || r.hash !== rowHash(r)) return { ok: false, brokenAt: r.id }; prev = r.hash; n++; }
  return { ok: true, entries: n };
}
const notify = (uid, message) => run('INSERT INTO notifications(user_id,message,created) VALUES(?,?,?)', uid, message, Date.now());
const flag = (uid, severity, kind, detail) => run('INSERT INTO events(user_id,severity,kind,detail,created) VALUES(?,?,?,?,?)', uid, severity, kind, detail, Date.now());
const setting = async (k) => (await get('SELECT value FROM settings WHERE key=?', k)).value;
module.exports = { init, get, all, run, tx, post, balance, verifyLedger, notify, flag, setting };
