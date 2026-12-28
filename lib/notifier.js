const env = process.env;
// Sends a verification code by email (Resend) or SMS (Africa's Talking).
module.exports = async function deliver(channel, to, code) {
  const text = `Your Bitcoin Motor Miner code is ${code}. It expires in 10 minutes. Never share it.`;
  if (channel === 'email' && env.RESEND_API_KEY) {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ from: env.MAIL_FROM, to, subject: 'Your verification code', text }) });
    if (!r.ok) console.error('email delivery failed', r.status);
  } else if (channel === 'sms' && env.AT_API_KEY) {
    const r = await fetch('https://api.africastalking.com/version1/messaging', { method: 'POST', headers: { apiKey: env.AT_API_KEY, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ username: env.AT_USERNAME, to: '+' + to, message: text }) });
    if (!r.ok) console.error('sms delivery failed', r.status);
  } else if (env.NODE_ENV !== 'production') console.log(`[DEV CODE] ${channel} ${to}: ${code}`);
  else console.error(`No ${channel} provider configured`);
};
