const TABS = ['Overview', 'Users', 'Mining', 'Verification', 'M-Pesa', 'Ledger', 'Suspicious', 'Support', 'Settings'];
let data, tab = 'Overview', filter = '', search = '';
const operatorSendHistory = () => `<div class="card" style="margin-bottom:14px"><h2>Historical operator sends</h2>${table(['Reference / date', 'To', 'Amount', 'Receipt', 'Status', 'Note', ''], data.sends.map((s) => [`<code>${esc(s.wref)}</code><br><span class="mute">${when(s.created)}</span>`, esc(s.destination), money(s.amount, 'KES'), esc(s.receipt || '—'), s.status === 'unclear' ? '<span class="tag sim">Unclear, check</span>' : badge(s.status), esc(s.note || ''),
  ['processing', 'unclear'].includes(s.status) ? `<button class="small ghost" data-check="${s.id}">Check</button>` : '']))}</div>`;
const act = (label, kind, action, id) => `<button class="small ghost" data-kind="${kind}" data-action="${action}" data-id="${id}">${label}</button>`;
const stat = (l, v) => `<div class="card"><div class="mute">${l}</div><div class="big">${v}</div></div>`;
const actions = (w) => ['under_review', 'pending_verification'].includes(w.status) ? act('Reject', 'withdrawal', 'reject', w.id) : ['processing', 'timed_out'].includes(w.status) ? act('Check provider', 'withdrawal', 'refresh', w.id) + act('Close as failed', 'withdrawal', 'mark_failed', w.id) : '';
function applySearch() { const q = search.toLowerCase(); document.querySelectorAll('#mrows tr').forEach((r, i) => { if (i) r.hidden = !r.textContent.toLowerCase().includes(q); }); }
const VIEWS = {
  Overview: () => { const t = data.totals; return `<div class="banner"><b>No live mining, wallet, or cash-out providers are connected.</b> Historical app-ledger values are not proof of on-chain funds or reserves.</div><div class="grid">${stat('Users', t.users)}${stat('Connected miners', t.activeMotors)}${stat('Historical ledger (unverified)', btc(t.legacyLedgerSats))}${stat('Historical withdrawals held', btc(t.heldSats))}${stat('Historical provider-confirmed payouts', btc(t.paidSats))}</div>
    <div class="card"><h2>Ledger integrity</h2><p class="${data.integrity.ok ? 'green' : 'red'}">${data.integrity.ok ? `✓ Hash chain verified (${data.integrity.entries} entries; does not prove wallet reserves)` : `✗ Broken at entry ${data.integrity.brokenAt}`}</p><p><a href="/api/admin/report">Download historical ledger report (CSV)</a></p></div>`; },
  Users: () => `<div class="card">${table(['ID', 'Name', 'Email', 'Status', 'KYC', 'Historical ledger (unverified)', 'Actions'], data.users.map((u) => [u.id, esc(u.name), esc(u.email), esc(u.status), esc(u.kyc) + (u.kycData ? `<br><span class="mute">${esc(Object.values(u.kycData).join(' · '))}</span>` : ''), btc(u.legacyLedgerSats),
    act(u.status === 'active' ? 'Suspend' : 'Activate', 'user', u.status === 'active' ? 'suspend' : 'activate', u.id) + (u.kyc === 'pending' ? act('Approve KYC', 'user', 'kyc_approve', u.id) + act('Reject KYC', 'user', 'kyc_reject', u.id) : '')]))}</div>`,
  Mining: () => `<div class="card"><h2>Mining provider status</h2><p class="mute">Not configured. Pool account telemetry, ASIC status, hashrate, accepted shares and pool payout history are unavailable. No rewards are calculated or credited.</p></div>`,
  Verification: () => {
    const yes = (v, l) => `<span class="${v ? 'green' : 'red'}">${v ? '✓' : '✗'} ${l}</span>`;
    const CONFIRM = { not_sent: 'Not sent', awaiting_provider: 'Awaiting provider', confirmed: '✓ Confirmed', provider_failed: 'Provider: failed', refused: 'Provider refused', unclear: '⚠ Unclear, check provider', mismatch: '⚠ Mismatch', admin_closed: 'Closed by admin' };
    const rows = data.withdrawals.filter((w) => !filter || w.status === filter);
    return `<div style="margin-bottom:12px">${['', ...Object.keys(LABEL)].map((k) => `<button class="small ${k === filter ? '' : 'ghost'}" data-filter="${k}">${k ? LABEL[k] : 'All'} (${data.withdrawals.filter((w) => !k || w.status === k).length})</button>`).join('')}</div>
    <div class="card">${table(['Reference', 'User', 'Identity checks', 'Method / to', 'Amount', 'Status', 'Provider confirmation', 'Risk', 'History', 'Actions'], rows.map((w) => [`<code>${esc(w.wref)}</code><br><span class="mute">${when(w.created)}</span>`, `${esc(w.name)}<br><span class="mute">${esc(w.email)}</span>`,
      [yes(w.emailVerified, 'Email'), yes(w.phoneVerified, 'Phone'), yes(w.kyc === 'approved', 'KYC ' + esc(w.kyc)), 'Auth: ' + esc(w.authMethod || '—')].join('<br>'), `${esc(w.method)}<br>${esc(w.destination)}`,
      (w.currency === 'BTC' ? btc(w.sats) + ' BTC' : money(w.amount, w.currency)) + `<br><span class="mute">${btc(w.sats)} BTC</span>`, badge(w.status),
      `${esc(CONFIRM[w.confirmStatus] || '—')}<br><span class="mute">Request: ${esc(w.reference || '—')}<br>Confirmation: ${esc(w.confirmRef || '—')}</span>`, w.risk ? `<span class="gold">${esc(w.risk).replace(/; /g, '<br>')}</span>` : '—',
      `<details><summary>${w.history.length} steps</summary>${w.history.map((h) => `${esc(LABEL[h.status])} · ${esc(h.actor)} · ${when(h.created)}${h.note ? '<br><span class="mute">' + esc(h.note) + '</span>' : ''}`).join('<br>')}</details>`,
      actions(w)]))}</div>`;
  },
  'M-Pesa': () => {
    const rows = data.withdrawals.filter((w) => w.method === 'mpesa'), n = (...s) => rows.filter((w) => s.includes(w.status)).length;
    const st = data.settings;
    return `<div class="banner"><b>Sending is disabled.</b> This page is for historical records and provider-status checks only.</div>${operatorSendHistory()}<div class="grid">${stat('Awaiting action', n('pending_verification', 'under_review'))}${stat('Pending at Safaricom', n('processing', 'timed_out'))}${stat('Successful', n('successful'))}${stat('Failed', n('failed'))}${stat('Flagged for review', rows.filter((w) => w.risk && !['successful', 'failed', 'rejected', 'cancelled'].includes(w.status)).length)}${stat('Last known float', st.mpesa_float ? money(Number(st.mpesa_float), 'KES') : '—')}</div>
    <div class="card" style="margin-bottom:14px"><input id="search" placeholder="Search by user, email, reference or receipt" value="${esc(search)}" aria-label="Search"><button class="small ghost" data-tab="M-Pesa">Refresh</button> <a href="/api/admin/mpesa-report">Export CSV report</a>
    <div id="mrows">${table(['Reference / date', 'User / phone', 'Amount', 'Receipt', 'Status', 'Actions', 'Risk / note'], rows.map((w) => [`<code>${esc(w.wref)}</code><br><span class="mute">${when(w.created)}</span>`, `${esc(w.name)}<br><span class="mute">${esc(w.email)}<br>${esc(w.destination)}</span>`, `<b>${money(w.amount, 'KES')}</b><br><span class="mute">${money(w.usd)} · charge ${money(w.feeKes, 'KES')}</span>`, esc(w.receipt || '—'), badge(w.status), actions(w), `<div style="white-space:normal;min-width:180px"><span class="gold">${esc(w.risk || '')}</span><br><span class="mute">${esc(w.note || '')}</span></div>`]))}</div></div>`;
  },
  Ledger: () => `<div class="card"><p class="mute">Historical application ledger only; entries are not independently verified against pool records or Bitcoin transactions.</p>${table(['#', 'Date', 'User', 'Type', 'BTC', 'Reference'], data.ledger.map((l) => [l.id, when(l.created), l.user_id, l.type, btc(l.sats), esc(l.ref)]))}</div>`,
  Suspicious: () => `<div class="card">${table(['When', 'Severity', 'Event', 'User', 'Detail'], data.events.map((e) => [when(e.created), e.severity === 'high' ? '<b class="red">high</b>' : e.severity, esc(e.kind), e.user_id ?? '—', esc(e.detail)]))}</div>`,
  Support: () => data.tickets.length ? data.tickets.map((t) => `<div class="card" style="margin-bottom:12px"><b>${esc(t.subject)}</b> <span class="mute">${esc(t.email)}</span><p>${esc(t.message)}</p><form data-form="reply"><input type="hidden" name="id" value="${t.id}"><input name="reply" required value="${esc(t.reply || '')}" placeholder="Reply"><button>Send reply</button></form></div>`).join('') : '<p class="mute">No tickets.</p>',
  Settings: () => `<div class="card"><h2>Financial controls</h2><p>In-app cash-outs are disabled. Configuring legacy provider settings does not enable them or prove that user funds are held or backed.</p></div>`,
};
function render() {
  if (!data) { $('#app').innerHTML = `<div class="auth">${logo}<div class="card"><h2>Administrator sign in</h2><form data-form="login">${field('email', 'Email', 'email', 'required')}${field('password', 'Password', 'password', 'required')}${field('otp', '2FA code (if set)')}<button>Sign in</button></form></div></div>`; return; }
  $('#app').innerHTML = `<div class="shell"><nav>${logo}<br>${TABS.map((t) => `<a data-tab="${t}" class="${t === tab ? 'on' : ''}">${t}</a>`).join('')}<a data-tab="logout">Sign out</a></nav><main><header><h1>${tab}</h1><span class="pill gold">Admin</span></header>${VIEWS[tab]()}</main></div>`;
  applySearch();
}
async function load() {
  try { data = await api('admin/data'); } catch { data = null; }
  render();
}
document.addEventListener('click', async (e) => {
  const d = e.target.closest('[data-tab],[data-action],[data-filter],[data-check]')?.dataset; if (!d) return;
  if (d.filter !== undefined) { filter = d.filter; return render(); }
  try {
    if (d.tab === 'logout') { await api('logout', {}); data = null; return render(); }
    if (d.tab) { tab = d.tab; return await load(); }
    if (d.check) { await api('admin/send/check', { id: Number(d.check) }); toast('Asked Safaricom. Refresh in a moment.'); return await load(); }
    let note;
    if (d.action === 'mark_failed' || d.action === 'reject') { note = prompt(d.action === 'reject' ? 'Reason for rejection' : 'What did you check at the provider that proves no money was sent?'); if (!note) return; }
    else if (!confirm(`${d.action.replace('_', ' ')} #${d.id}?`)) return;
    await api('admin/' + d.kind, { id: Number(d.id), action: d.action, note }); await load();
  } catch (err) { toast(err.message); await load(); }
});
document.addEventListener('input', (e) => { if (e.target.id === 'search') { search = e.target.value; applySearch(); } });
onSubmit({
  login: async (d) => { await api('admin/login', d); await load(); },
  reply: async (d) => { await api('admin/reply', d); toast('Sent'); await load(); },
});
load();
