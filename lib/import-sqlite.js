// One-time copy of the earlier SQLite database into an empty Postgres. The SQLite file is only read.
const fs = require('node:fs');

const TABLES = ['users', 'sessions', 'codes', 'sim_sessions', 'ledger', 'withdrawals', 'notifications', 'tickets', 'events', 'settings', 'callback_log', 'withdrawal_history'];
const WITH_ID = TABLES.filter((t) => !['sessions', 'codes', 'settings'].includes(t));
// Status names used by older versions of the app.
const OLD_STATUS = { pending: 'under_review', completed: 'successful', unknown: 'processing' };

module.exports = async function importSqlite(pg, file) {
  if (!fs.existsSync(file)) return;
  // Settings are written on every start, so their presence means this Postgres is already in use.
  if ((await pg.query('SELECT 1 FROM settings LIMIT 1')).rowCount) return;
  const { DatabaseSync } = require('node:sqlite');
  const old = new DatabaseSync(file);
  try {
    const present = new Set(old.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
    for (const table of TABLES.filter((t) => present.has(t))) {
      const rows = old.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
      for (const row of rows) {
        if (table === 'withdrawals') { row.status = OLD_STATUS[row.status] || row.status; row.wref ??= 'BMM-LEGACY-' + row.id; }
        const cols = Object.keys(row);
        await pg.query(`INSERT INTO ${table}(${cols.join(',')}) VALUES(${cols.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row));
      }
      console.log(`Imported ${rows.length} rows into ${table}`);
    }
    for (const t of WITH_ID) await pg.query(`SELECT setval(pg_get_serial_sequence('${t}','id'), COALESCE(MAX(id),0)+1, false) FROM ${t}`);
  } finally { old.close(); }
};
