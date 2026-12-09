'use strict';
// ---------- utils ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } };
const state = { token: null, user: null, settings: {}, perms: [], branches: [], branch: null, roles: {}, offline: false };
try { state.token = localStorage.getItem('token'); } catch { }
const pages = {};
const hasPerm = p => !p || state.perms.includes('*') || state.perms.includes(p);
const isAdmin = () => state.perms.includes('*');
const cur = () => state.settings.currency || '₪';
const money = n => `${cur()}${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = n => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
const today = () => new Date().toLocaleDateString('sv');
const nowLocal = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'u' + Date.now() + Math.random().toString(16).slice(2));

function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', 3200);
}

// ---------- api ----------
async function api(path, method = 'GET', body) {
  let r;
  try {
    r = await fetch('/api' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}),
        ...(state.branch && isAdmin() ? { 'X-Branch': String(state.branch.id) } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    setOffline(true);
    throw Object.assign(new Error('لا يوجد اتصال بالخادم'), { offline: true });
  }
  setOffline(false);
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/login') { logoutLocal(); throw new Error('انتهت الجلسة'); }
  if (!r.ok) throw new Error(data.error || 'حدث خطأ');
  return data;
}
function logoutLocal() { state.token = null; state.user = null; try { localStorage.removeItem('token'); } catch { } render(); }
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
const track = (event, detail = '') => { if (state.token && !state.offline) api('/audit/event', 'POST', { event, detail }).catch(() => { }); };

// ---------- modal ----------
function modal(title, bodyHtml, onSave, saveLabel = 'حفظ', opts = {}) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal ${opts.wide ? 'wide' : ''}"><h2>${esc(title)}</h2><form>${bodyHtml}
    <div class="actions">${onSave ? `<button class="btn" type="submit">${saveLabel}</button>` : ''}<button class="btn sec" type="button" data-x>${onSave ? 'إلغاء' : 'إغلاق'}</button></div></form></div>`;
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
  $('[data-x]', bg).onclick = close;
  $('form', bg).onsubmit = guard(async e => {
    e.preventDefault();
    if (!onSave) return close();
    await onSave(Object.fromEntries(new FormData(e.target)), bg);
    close();
  });
  const first = $('input:not([type=hidden]),select', bg); if (first && !opts.noFocus) first.focus();
  bg.close = close;
  return bg;
}
const confirmBox = (msg, fn) => modal('تأكيد', `<p>${esc(msg)}</p>`, fn, 'نعم');

function printHtml(html, title = 'طباعة') {
  const w = window.open('', '_blank', 'width=520,height=700');
  if (!w) return toast('اسمح بالنوافذ المنبثقة للطباعة', true);
  w.document.write(`<html dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    body{font-family:Tahoma,Arial,sans-serif;padding:12px;margin:0}table{width:100%;border-collapse:collapse}
    td,th{padding:4px;border-bottom:1px solid #ddd;text-align:right;font-size:13px}.totals div{display:flex;justify-content:space-between;padding:3px 0}
    .grand{font-weight:bold;font-size:17px;border-top:2px solid #000;margin-top:4px;padding-top:6px}
    .labels{display:flex;flex-wrap:wrap;gap:4px}.label{width:50mm;height:30mm;border:1px dashed #bbb;padding:1.5mm;text-align:center;overflow:hidden;page-break-inside:avoid;display:flex;flex-direction:column;justify-content:center}
    .label b{font-size:11px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.label small{font-size:9px}.label svg{width:100%;height:12mm}.label .pr{font-size:13px;font-weight:bold}
    @media print{.label{border:0}}</style></head><body>${html}</body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

// ---------- WhatsApp ----------
function waLink(phone, text) {
  let d = String(phone || '').replace(/\D/g, '');
  const cc = String(state.settings.phone_country_code || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0') && cc) d = cc + d.slice(1);
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}
function waSend(phone, text, what) {
  window.open(waLink(phone, text), '_blank');
  track('إرسال واتساب', what || '');
}

// ---------- icons ----------
const ic = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ICONS = {
  dash: ic('<circle cx="12" cy="12" r="9"/><path d="M12 12l4-3M7 15h.01M12 6v1M17 15h.01"/>'),
  cart: ic('<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h3l2.7 12.4a2 2 0 002 1.6h7.7a2 2 0 002-1.5L21 8H6"/>'),
  box: ic('<path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5M12 13v8"/>'),
  users: ic('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><circle cx="17.5" cy="9" r="2.6"/><path d="M17 14.5c2.4.1 4.1 1.6 4.5 4.5"/>'),
  wallet: ic('<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/>'),
  chart: ic('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 17v-4M12 17V8M16 17v-6"/>'),
  gear: ic('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.100 2.100M17 17l2.100 2.100M4.900 19.100L7 17M17 7l2.100-2.100"/>'),
  shield: ic('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9.500 12l2 2 3.500-4"/>'),
  out: ic('<path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9"/>'),
  warn: ic('<path d="M10.300 3.900L1.800 18a2 2 0 001.700 3h17a2 2 0 001.700-3L13.700 3.900a2 2 0 00-3.400 0zM12 9v4M12 17h.01"/>'),
  coin: ic('<circle cx="12" cy="12" r="9"/><path d="M15 9.500c-.5-1-1.600-1.500-3-1.500-1.700 0-3 .8-3 2s1.300 1.700 3 2 3 .8 3 2-1.300 2-3 2c-1.400 0-2.500-.5-3-1.500M12 6v2M12 16v2"/>'),
  clock: ic('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  receipt: ic('<path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2z"/><path d="M9 8h6M9 12h6"/>'),
  truck: ic('<path d="M2 6h12v10H2zM14 9h4l3 3v4h-7"/><circle cx="6.500" cy="18" r="1.800"/><circle cx="17.500" cy="18" r="1.800"/>'),
  money: ic('<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.500"/><path d="M6 12h.01M18 12h.01"/>'),
  cheque: ic('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 10h8M6 14h5M16 15l1.500-1.500L19 15"/>'),
  branch: ic('<path d="M3 21V9l9-5 9 5v12M9 21v-6h6v6"/>'),
  swap: ic('<path d="M7 7h13l-3-3M17 17H4l3 3"/>'),
  log: ic('<path d="M4 4h16v16H4zM8 9h8M8 13h8M8 17h5"/>'),
  barcode: ic('<path d="M4 5v14M8 5v14M12 5v14M16 5v14M20 5v14"/>'),
};

// ---------- routing ----------
const ROUTES = [
  ['dashboard', 'لوحة التحكم', 'dash', 'dashboard'],
  ['pos', 'نقطة البيع', 'cart', 'pos'],
  ['products', 'المنتجات', 'box', 'products.view'],
  ['customers', 'العملاء', 'users', 'customers'],
  ['invoices', 'الفواتير والمرتجعات', 'receipt', 'invoices'],
  ['debts', 'الديون', 'wallet', 'debts'],
  ['cheques', 'الشيكات', 'cheque', 'cheques'],
  ['purchases', 'المشتريات', 'truck', 'purchases'],
  ['suppliers', 'الموردين', 'users', 'suppliers'],
  ['transfers', 'تحويل بين الفروع', 'swap', 'transfers'],
  ['serials', 'بحث السيريال', 'barcode', 'serials'],
  ['expenses', 'المصاريف', 'money', 'expenses'],
  ['reports', 'التقارير', 'chart', 'reports'],
  ['branches', 'الفروع', 'branch', '*'],
  ['settings', 'الإعدادات والعملات', 'gear', '*'],
  ['users', 'المستخدمين', 'shield', '*'],
  ['audit', 'سجل الرقابة', 'log', '*'],
];
const routeName = () => (location.hash.replace('#/', '') || 'dashboard');
let lastRoute = null;

function applyMe(me) {
  state.user = me.user; state.settings = me.settings; state.perms = me.perms; state.branches = me.branches; state.roles = me.roles;
  const saved = lsGet('branch', null);
  state.branch = (isAdmin() && me.branches.find(b => b.id === saved)) || me.branch;
}

async function render() {
  const root = $('#root');
  if (!state.token) return renderLogin(root);
  if (!state.user) {
    try { const me = await api('/me'); applyMe(me); lsSet('me_cache', me); }
    catch (e) {
      const c = lsGet('me_cache', null);
      if (e.offline && c && c.user) applyMe(c); else return renderLogin(root);
    }
  }
  const name = routeName();
  const visible = ROUTES.filter(r => hasPerm(r[3]));
  const route = visible.find(r => r[0] === name) || visible[0];
  if (lastRoute !== route[0]) { lastRoute = route[0]; track('فتح شاشة', route[1]); }
  const branchHtml = isAdmin() && state.branches.length > 1
    ? `<select id="branchSel" title="الفرع الحالي">${state.branches.map(b => `<option value="${b.id}" ${b.id === state.branch.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>`
    : `<div class="branchname">${esc(state.branch?.name || '')}</div>`;
  root.innerHTML = `
    <div class="topbar no-print"><button id="menu">☰</button><b>${esc(state.settings.store_name)}</b></div>
    <div id="app">
      <aside id="side">
        <div class="brand">${esc(state.settings.store_name)} <span style="color:#38bdf8;width:22px;display:inline-flex">${ICONS.cart}</span></div>
        <div class="branchbox">${branchHtml}<div class="whoami">${esc(state.user.name)} · ${esc(state.roles[state.user.role] || state.user.role)}</div></div>
        <nav>
          ${visible.map(r => `<a href="#/${r[0]}" class="${r[0] === route[0] ? 'active' : ''}">${ICONS[r[2]]}<span>${r[1]}</span></a>`).join('')}
          <a class="logout" id="logout">${ICONS.out}<span>خروج</span></a>
        </nav>
      </aside>
      <main id="main"><div id="offbar" class="offbar hidden"></div><h1>${route[1]}</h1><div id="page">جارٍ التحميل...</div></main>
    </div>`;
  $('#menu').onclick = () => $('#side').classList.toggle('open');
  $('#side').onclick = e => { if (e.target.closest('a[href]')) $('#side').classList.remove('open'); };
  $('#logout').onclick = async () => { try { await api('/logout', 'POST'); } catch { } logoutLocal(); };
  const bs = $('#branchSel');
  if (bs) bs.onchange = () => { state.branch = state.branches.find(b => b.id === Number(bs.value)); lsSet('branch', state.branch.id); lastRoute = null; render(); };
  updateBanner();
  try { await pages[route[0]]($('#page')); }
  catch (e) { $('#page').innerHTML = `<p style="color:#dc2626">${esc(e.message)}</p>`; }
}
window.addEventListener('hashchange', render);

function renderLogin(root) {
  root.innerHTML = `<div class="login"><form id="lf"><h1>شباك ERP</h1><p style="text-align:center;color:#64748b;margin:-8px 0 16px">تسجيل الدخول</p>
    <div class="field"><label>اسم المستخدم</label><input name="username" autocomplete="username" required autofocus></div>
    <div class="field"><label>كلمة المرور</label><input name="password" type="password" autocomplete="current-password" required></div>
    <button class="btn" style="width:100%">دخول</button></form></div>`;
  $('#lf').onsubmit = guard(async e => {
    e.preventDefault();
    const r = await api('/login', 'POST', Object.fromEntries(new FormData(e.target)));
    state.token = r.token; try { localStorage.setItem('token', r.token); } catch { }
    state.user = null; lastRoute = null; render();
  });
}

// ---------- offline mode: queue of sales waiting for the server ----------
const getQueue = () => lsGet('pending_sales', []);
const setQueue = q => lsSet('pending_sales', q);
let syncing = false;
function setOffline(v) {
  if (state.offline === v) return;
  state.offline = v; updateBanner();
  if (!v) syncPending();
}
function updateBanner() {
  const el = $('#offbar'); if (!el) return;
  const q = getQueue(), failed = q.filter(s => s.error).length;
  if (!state.offline && !q.length) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.className = 'offbar' + (state.offline ? ' off' : failed ? ' bad' : '');
  el.innerHTML = (state.offline ? '⚠ لا يوجد اتصال بالخادم — تُحفظ المبيعات على هذا الجهاز وتُرسل تلقائياً عند عودة الاتصال. ' : '')
    + (q.length ? `<b>${q.length}</b> فاتورة بانتظار المزامنة${failed ? ` (منها ${failed} فشلت)` : ''} ` : '')
    + (q.length ? '<button class="btn sm sec" id="showq">عرض</button>' : '');
  const b = $('#showq'); if (b) b.onclick = showPending;
}
async function syncPending() {
  if (syncing || !state.token) return;
  const q = getQueue().filter(s => !s.error);
  if (!q.length) return;
  syncing = true; let done = 0;
  try {
    for (const s of q) {
      try {
        await api('/sales', 'POST', s.payload);
        setQueue(getQueue().filter(x => x.payload.client_uid !== s.payload.client_uid)); done++;
      } catch (e) {
        if (e.offline) break;
        setQueue(getQueue().map(x => x.payload.client_uid === s.payload.client_uid ? { ...x, error: e.message } : x));
      }
    }
  } finally { syncing = false; updateBanner(); }
  if (done) toast(`تمت مزامنة ${done} فاتورة مع الخادم`);
}
function showPending() {
  const q = getQueue();
  const bg = modal('فواتير بانتظار المزامنة', q.length ? `<table><thead><tr><th>الوقت</th><th>الإجمالي</th><th>الحالة</th><th></th></tr></thead><tbody>
    ${q.map(s => `<tr><td>${esc(s.payload.created_at)}</td><td>${money(s.preview.total)}</td><td>${s.error ? `<span class="badge red">${esc(s.error)}</span>` : '<span class="badge amber">بالانتظار</span>'}</td>
    <td>${s.error ? `<button type="button" class="btn sm danger" data-del="${esc(s.payload.client_uid)}">حذف</button>` : ''}</td></tr>`).join('')}</tbody></table>
    <p style="color:#64748b;font-size:13px">الفواتير الفاشلة رفضها الخادم (مثلاً عميل محذوف). راجعها يدوياً ثم احذفها.</p>` : '<p>لا توجد فواتير معلّقة</p>', null, '', { wide: true });
  bg.onclick = e => {
    const d = e.target.dataset.del;
    if (d) { setQueue(getQueue().filter(x => x.payload.client_uid !== d)); updateBanner(); bg.close(); showPending(); }
  };
  const form = $('form', bg), act = $('.actions', bg);
  const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = 'مزامنة الآن';
  b.onclick = async () => { setQueue(getQueue().map(s => ({ ...s, error: null }))); await syncPending(); bg.close(); updateBanner(); };
  if (q.length) act.prepend(b);
}
window.addEventListener('online', () => syncPending());
window.addEventListener('offline', () => setOffline(true));
setInterval(() => { if (getQueue().some(s => !s.error) && state.token) syncPending(); }, 20000);

// service worker (works on localhost / https) so the app itself can reload without internet
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { });

document.title = 'شباك ERP';
document.addEventListener('DOMContentLoaded', render);
