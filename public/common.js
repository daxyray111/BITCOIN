const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const btc = (s) => (s / 1e8).toLocaleString('en-US', { minimumFractionDigits: 8, maximumFractionDigits: 8 });
const money = (n, c = 'USD') => n == null || !isFinite(n) ? '—' : n.toLocaleString('en-US', { style: 'currency', currency: c });
const when = (t) => new Date(t).toLocaleString();
async function api(path, body) {
  const r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Request failed'), { status: r.status });
  return j;
}
let toastTimer;
function toast(m) { $('#toast').textContent = m; clearTimeout(toastTimer); toastTimer = setTimeout(() => ($('#toast').textContent = ''), 5000); }
const table = (head, rows) => rows.length ? `<div class="scroll"><table><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></div>` : '<p class="mute">Nothing here yet.</p>';
const field = (name, label, type = 'text', extra = '') => `<label for="f_${name}">${label}</label><input id="f_${name}" name="${name}" type="${type}" ${extra}>`;
const LABEL = { pending_verification: 'Pending Verification', under_review: 'Under Review', approved: 'Approved', processing: 'Processing', successful: 'Successful', failed: 'Failed', rejected: 'Rejected', cancelled: 'Cancelled', timed_out: 'Timed Out' };
const badge = (s) => `<span class="tag ${s === 'successful' ? 'real' : ['failed', 'rejected', 'cancelled'].includes(s) ? 'bad' : 'sim'}">${esc(LABEL[s] || s)}</span>`;
const logo = '<div class="logo"><div class="coin">₿</div><div>BITCOIN <span class="gold">MOTOR MINER</span></div></div>';
function onSubmit(handlers) {
  document.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector('button');
    const data = Object.fromEntries(new FormData(f));
    btn.disabled = true;
    try { await handlers[f.dataset.form](data, f); } catch (err) { toast(err.message); } finally { btn.disabled = false; }
  });
}
