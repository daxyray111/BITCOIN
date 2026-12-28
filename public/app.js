const PAGES = ['Dashboard', 'Start Mining', 'My Wallet', 'Convert BTC', 'Withdraw', 'Transactions', 'Referrals', 'Profile', 'Settings', 'Support'];
let me = null, market = {}, chart = [], page = 'Dashboard', authMode = 'login', pending = '', loadedAt = 0, idem = crypto.randomUUID?.() || String(Math.random()).slice(2).padEnd(20, '0');
const price = () => market.btc?.value, fx = () => market.kes?.value;
const usdOf = (sats) => price() ? sats / 1e8 * price() : null;

function authView() {
  const refq = new URLSearchParams(location.search).get('ref') || '';
  const channel = '<label>Send the code by</label><select name="channel"><option value="email">Email</option><option value="sms">SMS</option></select>';
  const forms = {
    login: ['Sign in', field('email', 'Email', 'email', 'required') + field('password', 'Password', 'password', 'required') + '<div id="otpbox" hidden>' + field('otp', '2FA code', 'text', 'inputmode="numeric"') + '</div>', 'Sign in'],
    register: ['Create your account', field('name', 'Full name', 'text', 'required') + field('email', 'Email', 'email', 'required') + field('phone', 'Phone number', 'tel', 'required placeholder="07XXXXXXXX"') + field('password', 'Password (10+ characters)', 'password', 'required minlength="10"') + field('ref', 'Referral code (optional)', 'text', `value="${esc(refq)}"`) + channel, 'Create account'],
    verify: ['Verify your account', `<p class="mute">Enter the 6-digit code for ${esc(pending)}.</p>` + field('code', 'Code', 'text', 'required inputmode="numeric"'), 'Verify'],
    forgot: ['Recover password', field('email', 'Email', 'email', 'required') + channel, 'Send reset code'],
    reset: ['Set a new password', field('code', 'Reset code', 'text', 'required') + field('password', 'New password', 'password', 'required minlength="10"'), 'Update password'],
  };
  const [title, body, cta] = forms[authMode];
  $('#app').innerHTML = `<div class="auth">${logo}<div class="card"><h2>${title}</h2><form data-form="${authMode}">${body}<button>${cta}</button></form>
    <div class="links">${authMode === 'login' ? '<a data-mode="register">Create account</a><a data-mode="forgot">Forgot password?</a>' : '<a data-mode="login">Back to sign in</a>'}${authMode === 'verify' ? '<a data-resend="1">Resend code</a>' : ''}</div></div>
    <p class="mute" style="text-align:center;margin-top:14px;font-size:12px">Motor rewards are simulated for demonstration. They are not money and cannot be withdrawn.</p></div>`;
}

const motor = () => {
  const teeth = Array.from({ length: 12 }, (_, i) => `<rect x="121" y="32" width="18" height="24" rx="4" fill="#c98a0b" transform="rotate(${i * 30} 130 130)"/>`).join('');
  const sparks = [70, 100, 160, 190].map((x, i) => `<text class="spark" x="${x}" y="80" fill="#27d98a" font-size="18" style="animation-delay:${i * .35}s">₿</text>`).join('');
  return `<div class="card motor ${me.sim.active ? 'on' : ''}" id="motor"><span class="tag sim">SIMULATED · 1 BTC PER SECOND · NOT REAL MONEY</span><br>
  <svg viewBox="0 0 260 260" role="img" aria-label="Mining motor"><circle class="glow" cx="130" cy="130" r="118" fill="none" stroke="${me.sim.active ? '#27d98a' : '#1f2a47'}" stroke-width="5"/>
  <g class="rotor">${teeth}<circle cx="130" cy="130" r="80" fill="#f5b92e"/><circle cx="130" cy="130" r="60" fill="#0d1426"/>${[0, 60, 120].map((a) => `<rect x="72" y="125" width="116" height="10" rx="5" fill="#f5b92e" transform="rotate(${a} 130 130)"/>`).join('')}</g>
  <circle cx="130" cy="130" r="32" fill="#ffd15c"/><text x="130" y="144" text-anchor="middle" font-size="40" font-weight="900" fill="#2b1c00">₿</text>${sparks}</svg>
  <div class="mute">Session timer</div><div class="big" data-live="timer">00:00:00</div>
  <div class="mute">Simulated coins mined</div><div class="big gold"><span data-live="total">0</span> BTC</div>
  <button class="${me.sim.active ? 'stop' : 'go'}" data-motor="${me.sim.active ? 'stop' : 'start'}">${me.sim.active ? '■ STOP MOTOR' : '▶ START MOTOR'}</button></div>`;
};
const stat = (label, value, sub = '') => `<div class="card"><div class="mute">${label}</div><div class="big">${value}</div><div class="mute">${sub}</div></div>`;
const balances = () => `<div class="grid">
  <div class="card"><span class="tag real">VERIFIED · WITHDRAWABLE</span><div class="big green">${btc(me.realSats)} BTC</div><div class="big" data-live="realUsd">—</div></div>
  <div class="card"><span class="tag sim">SIMULATED · DEMO ONLY</span><div class="big gold"><span data-live="total">0</span> BTC</div><div class="mute">Illustrative value <span data-live="simUsd">—</span></div></div></div>`;
const chartCard = () => `<div class="card"><h2>Bitcoin price, last 24 hours</h2><div class="big" data-live="price">—</div><canvas id="chart"></canvas><div class="mute" style="font-size:12px" data-live="source"></div></div>`;
const amountOf = (w) => w.currency === 'BTC' ? btc(w.sats) + ' BTC' : money(w.amount, w.currency);
const wTable = () => table(['Date', 'Reference', 'Method', 'To', 'Amount', 'Status', 'Provider confirmation'], me.withdrawals.map((w) => [when(w.created), `<code>${esc(w.wref)}</code>`, esc(w.method), esc(w.destination), amountOf(w), badge(w.status), esc(w.confirmRef || '—')]));
const contact = (ch, label, ok) => `<div><b>${label}</b> ${ok ? '<span class="tag real">VERIFIED</span>' : `<span class="tag sim">NOT VERIFIED</span> <button class="small ghost" data-send="${ch}">Send code</button><form data-form="contact"><input type="hidden" name="channel" value="${ch}">${field('code', label + ' code', 'text', 'required inputmode="numeric"')}<button class="small">Verify</button></form>`}</div>`;
const mpesaTable = () => table(['Reference', 'Date and time', 'M-Pesa number', 'USD', 'KES sent', 'Charge', 'Receipt', 'Status'], me.withdrawals.filter((w) => w.method === 'mpesa').map((w) => [`<code>${esc(w.wref)}</code>`, when(w.created), esc(w.destination), money(w.usd), money(w.amount, 'KES'), money(w.feeKes, 'KES'), esc(w.receipt || '—'), badge(w.status)]));
const mpesaPreview = () => {
  const el = $('#mpreview'); if (!el) return;
  const value = Number($('#f_mamount').value), cur = $('#f_mcur').value;
  if (!fx() || !price()) return (el.textContent = 'Waiting for live rates…');
  const gross = Math.floor(cur === 'USD' ? value * fx() : value);
  if (!(gross > 0)) return (el.textContent = `1 USD = KES ${fx().toFixed(2)}`);
  const band = me.mpesa.bands.find(([upTo]) => gross <= upTo) || me.mpesa.bands.at(-1), fee = band ? band[1] : 0;
  el.innerHTML = `Rate: 1 USD = KES ${fx().toFixed(2)}<br>Amount: ${money(gross / fx())} = ${money(gross, 'KES')}<br>Transaction charge: ${money(fee, 'KES')}<br><b>You receive: ${money(Math.max(0, gross - fee), 'KES')}</b><br>Balance used: ${btc(Math.ceil(gross / fx() / price() * 1e8))} BTC`;
};
const mpesaCard = (otp, blocked) => `<div class="card"><h2>${me.mpesa.logo ? '<img src="mpesa-logo.png" alt="M-Pesa" style="height:32px;vertical-align:middle">' : '<span class="tag real">M-PESA</span>'} Withdraw to M-Pesa</h2>
  ${me.mpesa.sandbox ? '<p class="gold">Sandbox mode: test payments only.</p>' : ''}${me.providers.mpesa ? '' : '<p class="red">Not yet configured by the operator.</p>'}
  <p>Registered Safaricom number<br><b>${me.mpesa.phone ? '+' + esc(me.mpesa.phone) : '<span class="red">Your number is not a Safaricom format</span>'}</b></p>
  <form data-form="withdraw"><input type="hidden" name="method" value="mpesa">
  <label for="f_mcur">Currency</label><select name="currency" id="f_mcur"><option>KES</option><option>USD</option></select>
  <label for="f_mamount">Amount</label><input id="f_mamount" name="amount" type="number" step="any" min="0" required>
  <p class="mute" id="mpreview" style="margin-top:10px"></p><p class="mute">KES ${me.mpesa.minKes} to ${me.mpesa.maxKes} per payment.</p>${otp}
  <button ${me.providers.mpesa && me.mpesa.phone && !blocked ? '' : 'disabled'}>Review withdrawal</button></form></div>`;
const confirmCard = () => {
  const w = me.withdrawals.find((x) => x.status === 'pending_verification'); if (!w) return '';
  return `<div class="card" style="border-color:var(--gold);margin-bottom:14px"><h2>Confirm your withdrawal</h2><p><code>${esc(w.wref)}</code></p><p>${esc(w.method)} · <b>${amountOf(w)}</b> · to ${esc(w.destination)} · ${btc(w.sats)} BTC held</p>
    ${w.method === 'mpesa' ? `<p>Amount ${money(w.usd)} · charge ${money(w.feeKes, 'KES')} · <b>you receive ${money(w.amount, 'KES')}</b></p>` : ''}
    <p class="mute">${me.twoFactor ? 'Enter the code from your authenticator app.' : 'Enter the one-time code we sent you.'} Expires 10 minutes after the request.</p>
    <form data-form="confirm"><input type="hidden" name="id" value="${w.id}">${field('otp', 'Code', 'text', 'required inputmode="numeric"')}<button>Confirm Withdrawal</button></form><button class="ghost" data-cancel="${w.id}">Cancel and release funds</button></div>`;
};
const ledgerTable = (rows) => table(['Date', 'Type', 'BTC', 'Reference'], rows.map((l) => [when(l.created), esc(l.type), btc(l.sats), esc(l.ref)]));

const VIEWS = {
  Dashboard: () => balances() + `<div class="grid">${stat('Mining status', me.sim.active ? '<span class="green">● Active</span>' : '<span class="mute">○ Inactive</span>')}
    ${stat('Mining speed', me.sim.active ? '1 BTC/s' : '0 BTC/s', 'simulated')}${stat('Today’s earnings', '<span data-live="today">0</span>', 'simulated BTC, Nairobi day')}
    ${stat('Total mined', '<span data-live="total">0</span>', 'simulated BTC')}${stat('Withdrawn', btc(me.withdrawals.filter((w) => w.status === 'successful').reduce((s, w) => s + w.sats, 0)), 'BTC, completed payouts')}</div>
    <div class="two">${motor()}${chartCard()}</div><div class="card"><h2>Withdrawal history</h2>${wTable()}</div>`,
  'Start Mining': () => `<div class="two">${motor()}<div class="card"><h2>Recent sessions (simulated)</h2>${table(['Started', 'Duration', 'BTC'], me.sessions.map((s) => [when(s.started), s.stopped ? Math.round((s.stopped - s.started) / 1000) + ' s' : 'running', s.stopped ? btc((s.stopped - s.started) * 100000) : '…']))}
    <p class="mute" style="margin-top:12px">Real earnings appear in My Wallet only when the connected mining backend confirms a payout. This button does not perform real mining.</p></div></div>`,
  'My Wallet': () => balances() + `<div class="card"><h2>Deposit history (verified mining payouts)</h2>${ledgerTable(me.ledger.filter((l) => l.type === 'mining_payout'))}</div>`,
  'Convert BTC': () => `<div class="two"><div class="card"><h2>Live converter</h2>${field('conv', 'Amount in BTC', 'number', `step="any" min="0" value="${me.realSats / 1e8}"`)}<p style="margin-top:14px">USD</p><div class="big" data-live="convUsd">—</div><p>KES</p><div class="big" data-live="convKes">—</div><p class="mute">The rate is locked only when you submit a withdrawal.</p></div>${chartCard()}</div>`,
  Withdraw: () => {
    const need = [!me.emailVerified && 'email verification', !me.phoneVerified && 'phone verification', me.kyc !== 'approved' && 'identity verification'].filter(Boolean);
    const otp = me.twoFactor ? '' : '<label>Send my one-time code by</label><select name="channel"><option value="sms">SMS</option><option value="email">Email</option></select>';
    const card = (id, title, inner) => `<div class="card"><h2>${title}</h2>${me.providers[id] ? '' : '<p class="red">Not yet configured by the operator.</p>'}<form data-form="withdraw"><input type="hidden" name="method" value="${id}">${inner}${otp}<button ${me.providers[id] && !need.length ? '' : 'disabled'}>Continue</button></form></div>`;
    return balances() + (need.length ? `<div class="banner">Before withdrawing, complete: ${need.join(', ')} (see Profile).</div>` : '') + confirmCard() + `<p class="mute" style="margin-bottom:12px">Minimum ${money(me.minUsd)}. Stages: Pending Verification → Under Review → Approved → Processing → Successful. Successful means the payment provider confirmed it.</p><div class="two">
      ${mpesaCard(otp, need.length)}
      ${card('paypal', 'PayPal', field('destination', 'PayPal email', 'email', 'required') + field('amount', 'Amount (USD)', 'number', 'required step="0.01" min="1"'))}
      ${card('binance', 'Binance (BTC)', `<p class="mute">${me.binance ? 'Sends to ' + esc(me.binance) : 'Link your address in Settings first.'}</p>` + field('amount', 'Amount (BTC)', 'number', 'required step="0.00000001" min="0"'))}</div>
      <div class="card" style="margin-bottom:14px"><h2>M-Pesa history</h2>${mpesaTable()}</div><div class="card"><h2>All withdrawals</h2>${wTable()}</div>`;
  },
  Transactions: () => `<div class="card"><h2>M-Pesa withdrawals</h2>${mpesaTable()}</div><br><div class="card"><h2>Withdrawals</h2>${wTable()}</div><br><div class="card"><h2>Account ledger</h2>${ledgerTable(me.ledger)}</div>`,
  Referrals: () => `<div class="card"><h2>Invite friends</h2><p>Your code: <code>${esc(me.refCode)}</code></p><p style="margin:8px 0">Link: <code>${esc(location.origin)}/?ref=${esc(me.refCode)}</code></p></div><br><div class="card"><h2>Your referrals (${me.referrals.length})</h2>${table(['Name', 'Verified', 'Joined'], me.referrals.map((r) => [esc(r.name), r.verified ? 'Yes' : 'No', when(r.created)]))}</div>`,
  Profile: () => `<div class="two"><div class="card"><h2>Profile</h2><p><b>${esc(me.name)}</b></p><p>${esc(me.email)}</p><p>${esc(me.phone)}</p><p style="margin-top:10px">KYC: <span class="tag ${me.kyc === 'approved' ? 'real' : 'sim'}">${esc(me.kyc.toUpperCase())}</span></p></div>
    <div class="card"><h2>Identity verification</h2>${['none', 'rejected'].includes(me.kyc) ? `<form data-form="kyc"><label>ID type</label><select name="idType"><option>National ID</option><option>Passport</option></select>${field('idNumber', 'ID number', 'text', 'required')}${field('dob', 'Date of birth', 'date', 'required')}${field('country', 'Country', 'text', 'required value="Kenya"')}<button>Submit for review</button></form>` : `<p class="mute">Status: ${esc(me.kyc)}</p>`}</div></div>
    <div class="card" style="margin-bottom:14px"><h2>Contact verification</h2>${contact('email', 'Email', me.emailVerified)}<br>${contact('sms', 'Phone', me.phoneVerified)}</div>
    <div class="card"><h2>Notifications</h2>${table(['When', 'Message'], me.notifications.map((n) => [when(n.created), (n.seen ? '' : '<b class="gold">NEW </b>') + esc(n.message)]))}<button class="ghost" data-read="1">Mark all read</button></div>`,
  Settings: () => `<div class="two"><div class="card"><h2>Two-factor authentication</h2>${me.twoFactor ? '<p class="green">✓ Enabled</p>' : '<p class="mute">Required for withdrawals. Use Google Authenticator or similar.</p><button data-2fa="1">Set up 2FA</button><div id="twofa"></div>'}</div>
    <div class="card"><h2>Change password</h2><form data-form="password">${field('current', 'Current password', 'password', 'required')}${field('password', 'New password', 'password', 'required minlength="10"')}${me.twoFactor ? field('otp', '2FA code', 'text', 'required') : ''}<button>Change password</button></form></div>
    <div class="card"><h2>Binance account</h2><p class="mute">${me.binance ? 'Linked: ' + esc(me.binance) : 'Paste the BTC (Bitcoin network) deposit address from your Binance app.'}</p><form data-form="binance">${field('address', 'BTC deposit address', 'text', 'required')}${field('password', 'Your password', 'password', 'required')}${me.twoFactor ? field('otp', '2FA code', 'text', 'required') : ''}<button>Link address</button></form></div></div>`,
  Support: () => `<div class="two"><div class="card"><h2>Contact support</h2><form data-form="support">${field('subject', 'Subject', 'text', 'required')}<label>Message</label><textarea name="message" rows="5" required></textarea><button>Send</button></form></div>
    <div class="card"><h2>Your tickets</h2>${me.tickets.length ? me.tickets.map((t) => `<p><b>${esc(t.subject)}</b><br>${esc(t.message)}<br><span class="${t.reply ? 'green' : 'mute'}">${esc(t.reply || 'Awaiting reply')}</span></p><br>`).join('') : '<p class="mute">No tickets.</p>'}</div></div>`,
};

function render() {
  if (!me) return authView();
  const unread = me.notifications.filter((n) => !n.seen).length;
  $('#app').innerHTML = `<div class="shell"><nav>${logo}<br>${PAGES.map((p) => `<a data-page="${p}" class="${p === page ? 'on' : ''}">${p}</a>`).join('')}<a data-logout="1">Sign out</a></nav>
    <main><header><h1>${page}</h1><div><span class="pill">BTC <b class="gold" data-live="price">—</b></span> <a class="pill" data-page="Profile">🔔 ${unread}</a></div></header>
    <div class="banner"><b>Simulation notice:</b> the motor shows demonstration rewards only. They have no cash value and cannot be withdrawn.</div>${VIEWS[page]()}</main></div>`;
  $('nav a.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  live(); draw(); mpesaPreview();
}
function live() {
  if (!me) return;
  const extra = me.sim.active ? Date.now() - loadedAt : 0;
  const total = me.sim.totalSats + extra * 100000, today = me.sim.todaySats + extra * 100000;
  const s = Math.floor((me.sim.active ? me.sim.sessionMs + extra : 0) / 1000);
  const conv = Number($('#f_conv')?.value || 0);
  const values = {
    total: btc(total), today: btc(today), simUsd: money(usdOf(total)), realUsd: money(usdOf(me.realSats)), price: money(price()),
    timer: [s / 3600, s / 60 % 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':'),
    convUsd: money(price() ? conv * price() : null), convKes: money(price() && fx() ? conv * price() * fx() : null, 'KES'),
    source: market.btc ? `Source: ${market.btc.source} · updated ${new Date(market.btc.at).toLocaleTimeString()}${market.kes ? ` · USD/KES ${market.kes.value.toFixed(2)}` : ''}` : 'Live price unavailable right now',
  };
  for (const el of document.querySelectorAll('[data-live]')) el.textContent = values[el.dataset.live];
}
function draw() {
  const c = $('#chart'); if (!c) return;
  const w = (c.width = c.clientWidth * 2), h = (c.height = 400), g = c.getContext('2d');
  if (chart.length < 2) { g.fillStyle = '#8d99b8'; g.font = '26px system-ui'; g.fillText('Chart data unavailable', 20, 200); return; }
  const v = chart.map((p) => p[1]), lo = Math.min(...v), hi = Math.max(...v);
  g.beginPath(); v.forEach((y, i) => g[i ? 'lineTo' : 'moveTo'](i / (v.length - 1) * w, h - 40 - (y - lo) / (hi - lo || 1) * (h - 80)));
  g.strokeStyle = '#f5b92e'; g.lineWidth = 4; g.stroke(); g.lineTo(w, h); g.lineTo(0, h); g.fillStyle = '#f5b92e18'; g.fill();
  g.fillStyle = '#8d99b8'; g.font = '24px system-ui'; g.fillText(money(hi), 8, 26); g.fillText(money(lo), 8, h - 8);
}
async function load() {
  try { me = await api('me'); loadedAt = Date.now(); } catch (e) { if (e.status === 401 || e.status === 403) me = null; else throw e; }
  render();
}
async function prices() { try { market = await api('market'); chart = (await api('history')).value; live(); draw(); mpesaPreview(); } catch { /* keep last values */ } }

document.addEventListener('click', async (e) => {
  const d = e.target.closest('[data-page],[data-mode],[data-motor],[data-logout],[data-2fa],[data-read],[data-resend],[data-send],[data-cancel]')?.dataset;
  if (!d) return;
  try {
    if (d.page) { page = d.page; await load(); }
    else if (d.mode) { authMode = d.mode; render(); }
    else if (d.motor) { await api('motor/' + d.motor, {}); await load(); }
    else if (d.logout) { await api('logout', {}); me = null; authMode = 'login'; render(); }
    else if (d.resend) toast((await api('resend', { email: pending })).message);
    else if (d.send) toast((await api('contact/send', { channel: d.send })).message);
    else if (d.cancel) { await api('withdraw/cancel', { id: Number(d.cancel) }); await load(); }
    else if (d.read) { await api('notifications/read', {}); await load(); }
    else if (d['2fa']) { const r = await api('2fa/setup', {}); $('#twofa').innerHTML = `<p style="margin-top:10px">Add this key to your authenticator app:</p><p><code>${r.secret}</code></p><p><a href="${esc(r.uri)}">Open in authenticator</a></p><form data-form="enable">${field('otp', 'Code from the app', 'text', 'required')}<button>Enable 2FA</button></form>`; }
  } catch (err) { toast(err.message); }
});
document.addEventListener('input', () => { live(); mpesaPreview(); });
const done = async (r) => { toast(r.message); await load(); };
onSubmit({
  register: async (d) => { const r = await api('register', d); pending = d.email; authMode = 'verify'; render(); toast(r.message); },
  verify: async (d) => { await api('verify', { email: pending, ...d }); await load(); },
  login: async (d) => { const r = await api('login', d); if (r.needs2fa) { $('#otpbox').hidden = false; return toast('Enter your 2FA code'); } if (r.needsVerification) { pending = d.email; authMode = 'verify'; return render(); } await load(); },
  forgot: async (d) => { const r = await api('forgot', d); pending = d.email; authMode = 'reset'; render(); toast(r.message); },
  reset: async (d) => { const r = await api('reset', { email: pending, ...d }); authMode = 'login'; render(); toast(r.message); },
  kyc: async (d) => done(await api('kyc', d)),
  enable: async (d) => done(await api('2fa/enable', d)),
  password: async (d) => done(await api('password', d)),
  binance: async (d) => done(await api('binance', d)),
  support: async (d) => done(await api('support', d)),
  // Same key on retry, new key only after the server accepts: no duplicate payouts.
  withdraw: async (d) => { const w = await api('withdraw', { ...d, idempotencyKey: idem }); idem = crypto.randomUUID?.() || Date.now() + '-' + String(Math.random()).slice(2); await load(); toast(`${w.wref}: confirm it to continue`); scrollTo(0, 0); },
  confirm: async (d) => { const w = await api('withdraw/confirm', d); await load(); toast(`${w.wref}: ${LABEL[w.status]}`); },
  contact: async (d) => done(await api('contact/verify', d)),
});
setInterval(live, 100);
setInterval(prices, 30000);
load().then(prices);
