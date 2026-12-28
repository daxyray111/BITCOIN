-- Times are milliseconds since 1970 (BIGINT). Flags are 0/1 integers.
CREATE TABLE IF NOT EXISTS users(id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, phone_enc TEXT NOT NULL, phone_hash TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL, verified INTEGER DEFAULT 0, status TEXT DEFAULT 'active', kyc_status TEXT DEFAULT 'none', kyc_enc TEXT,
  totp_enc TEXT, totp_pending TEXT, totp_last BIGINT DEFAULT 0, binance_enc TEXT, ref_code TEXT UNIQUE NOT NULL, referred_by BIGINT, created BIGINT NOT NULL,
  email_verified INTEGER DEFAULT 0, phone_verified INTEGER DEFAULT 0, binance_changed BIGINT DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id BIGINT, role TEXT NOT NULL, expires BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS codes(user_id BIGINT, purpose TEXT, hash TEXT, expires BIGINT, tries INTEGER DEFAULT 0, PRIMARY KEY(user_id,purpose));
-- Simulated mining lives here ONLY. Nothing in this table ever reaches the ledger.
CREATE TABLE IF NOT EXISTS sim_sessions(id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL, started BIGINT NOT NULL, stopped BIGINT);
CREATE UNIQUE INDEX IF NOT EXISTS one_motor ON sim_sessions(user_id) WHERE stopped IS NULL;
-- Real money. Append only, hash chained.
CREATE TABLE IF NOT EXISTS ledger(id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL, type TEXT NOT NULL, sats BIGINT NOT NULL, ref TEXT UNIQUE NOT NULL, created BIGINT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS withdrawals(id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL, idem TEXT NOT NULL, method TEXT NOT NULL, dest_enc TEXT NOT NULL, dest_hash TEXT NOT NULL,
  sats BIGINT NOT NULL, amount DOUBLE PRECISION NOT NULL, currency TEXT NOT NULL, btc_usd DOUBLE PRECISION NOT NULL, usd_kes DOUBLE PRECISION NOT NULL, status TEXT NOT NULL, reference TEXT, note TEXT, created BIGINT NOT NULL, updated BIGINT NOT NULL,
  wref TEXT, confirm_status TEXT, confirm_ref TEXT, confirmed_at BIGINT, auth_method TEXT, risk TEXT, fee_kes BIGINT DEFAULT 0, queried_at BIGINT DEFAULT 0, UNIQUE(user_id,idem));
CREATE UNIQUE INDEX IF NOT EXISTS wd_ref ON withdrawals(wref);
CREATE TABLE IF NOT EXISTS notifications(id BIGSERIAL PRIMARY KEY, user_id BIGINT, message TEXT, seen INTEGER DEFAULT 0, created BIGINT);
CREATE TABLE IF NOT EXISTS tickets(id BIGSERIAL PRIMARY KEY, user_id BIGINT, subject TEXT, message TEXT, reply TEXT, created BIGINT);
CREATE TABLE IF NOT EXISTS events(id BIGSERIAL PRIMARY KEY, user_id BIGINT, severity TEXT, kind TEXT, detail TEXT, created BIGINT);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS callback_log(id BIGSERIAL PRIMARY KEY, withdrawal_id BIGINT, kind TEXT NOT NULL, ip TEXT, body TEXT NOT NULL, created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS withdrawal_history(id BIGSERIAL PRIMARY KEY, withdrawal_id BIGINT NOT NULL, status TEXT NOT NULL, actor TEXT NOT NULL, note TEXT, created BIGINT NOT NULL);
-- The administrator's own M-Pesa payments from the business account. Not user money, so no ledger entry.
CREATE TABLE IF NOT EXISTS admin_sends(id BIGSERIAL PRIMARY KEY, idem TEXT UNIQUE NOT NULL, wref TEXT UNIQUE NOT NULL, dest_enc TEXT NOT NULL, amount BIGINT NOT NULL,
  status TEXT NOT NULL, reference TEXT, receipt TEXT, note TEXT, created BIGINT NOT NULL, updated BIGINT NOT NULL);

CREATE OR REPLACE FUNCTION append_only() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE OR REPLACE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION append_only();
CREATE OR REPLACE TRIGGER callback_append_only BEFORE UPDATE OR DELETE ON callback_log FOR EACH ROW EXECUTE FUNCTION append_only();
CREATE OR REPLACE TRIGGER history_append_only BEFORE UPDATE OR DELETE ON withdrawal_history FOR EACH ROW EXECUTE FUNCTION append_only();
