// Usage: node scripts/security-credential.js path/to/SafaricomCertificate.cer
// Type the initiator password when asked. It is not stored. Use the sandbox or production certificate to match MPESA_ENV.
const fs = require('node:fs');
const c = require('node:crypto');
const cert = fs.readFileSync(process.argv[2] || (console.error('Give the certificate file path'), process.exit(1)));
const rl = require('node:readline').createInterface({ input: process.stdin, output: process.stderr, terminal: true });
rl._writeToOutput = (s) => { if (s.includes('password')) process.stderr.write(s); };
rl.question('Initiator password: ', (pw) => {
  rl.close(); process.stderr.write('\n');
  const key = new c.X509Certificate(cert).publicKey;
  console.log(c.publicEncrypt({ key, padding: c.constants.RSA_PKCS1_PADDING }, Buffer.from(pw)).toString('base64'));
});
