const c = require('node:crypto');
const prod = process.env.NODE_ENV === 'production';
let KEY;
if (/^[0-9a-f]{64}$/i.test(process.env.APP_KEY || '')) KEY = Buffer.from(process.env.APP_KEY, 'hex');
else if (prod) throw new Error('APP_KEY (64 hex chars) is required in production');
else { KEY = c.createHash('sha256').update('development-only-key').digest(); console.warn('WARNING: using an insecure development APP_KEY'); }

const hashPassword = (p) => { const s = c.randomBytes(16); return s.toString('hex') + ':' + c.scryptSync(p, s, 64).toString('hex'); };
const checkPassword = (p, stored) => { const [s, h] = stored.split(':'); return c.timingSafeEqual(c.scryptSync(String(p), Buffer.from(s, 'hex'), 64), Buffer.from(h, 'hex')); };
const sha = (v) => c.createHash('sha256').update(v).digest('hex');
const lookup = (v) => c.createHmac('sha256', KEY).update(v).digest('hex');
const encrypt = (v) => { const iv = c.randomBytes(12); const e = c.createCipheriv('aes-256-gcm', KEY, iv); const d = Buffer.concat([e.update(String(v), 'utf8'), e.final()]); return Buffer.concat([iv, e.getAuthTag(), d]).toString('base64'); };
const decrypt = (v) => { const b = Buffer.from(v, 'base64'); const d = c.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };
const safeEqual = (a, b) => c.timingSafeEqual(Buffer.from(sha(String(a))), Buffer.from(sha(String(b))));

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const newTotpSecret = () => Array.from(c.randomBytes(32), (b) => B32[b % 32]).join('');
function totp(secret, step) {
  const bits = [...secret.replace(/[\s=]/g, '').toUpperCase()].map((ch) => B32.indexOf(ch).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((x) => parseInt(x, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = c.createHmac('sha1', key).update(msg).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}
// Returns the matched time step so callers can refuse to accept the same code twice.
function totpStep(secret, code, lastStep = 0) {
  const now = Math.floor(Date.now() / 30000);
  for (const s of [now - 1, now, now + 1]) if (s > lastStep && safeEqual(totp(secret, s), String(code || ''))) return s;
  return 0;
}
module.exports = { prod, hashPassword, checkPassword, sha, lookup, encrypt, decrypt, safeEqual, newTotpSecret, totp, totpStep };
