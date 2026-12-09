'use strict';
// ---------- settings + currencies ----------
pages.settings = async function (el) {
  const [s, currencies] = await Promise.all([api('/settings'), api('/currencies')]);
  el.innerHTML = `<div class="grid2"><div class="panel"><h3>إعدادات المتجر</h3><div class="body"><form id="sf">
    <div class="field"><label>اسم المتجر</label><input name="store_name" value="${esc(s.store_name)}"></div>
    <div class="row"><div class="field"><label>العملة الأساسية</label><input name="currency" value="${esc(s.currency)}"></div>
    <div class="field"><label>حد تنبيه المخزون الافتراضي</label><input name="low_stock_default" type="number" min="0" value="${esc(s.low_stock_default)}"></div></div>
    <div class="row"><div class="field"><label>تنبيه انتهاء الصلاحية قبل (أيام)</label><input name="expiry_days" type="number" min="0" value="${esc(s.expiry_days)}"></div>
    <div class="field"><label>مفتاح الدولة لواتساب (مثال 970 أو 972 أو 962)</label><input name="phone_country_code" value="${esc(s.phone_country_code)}"></div></div>
    <div class="field"><label>نص أسفل الفاتورة</label><input name="receipt_footer" value="${esc(s.receipt_footer)}"></div>
    <h4 style="margin:14px 0 6px">الميزان الإلكتروني</h4>
    <p style="color:#64748b;font-size:13px;margin:0 0 8px">باركود الميزان 13 رقماً: بادئة + رمز المنتج (PLU) + 5 أرقام للوزن أو السعر + رقم تحقق. اضبط البادئة حسب ميزانك (غالباً 20 إلى 29).</p>
    <div class="row"><div class="field"><label>بادئة باركود الميزان</label><input name="scale_prefix" value="${esc(s.scale_prefix)}" maxlength="3"></div>
    <div class="field"><label>الرقم المضمّن في الباركود</label><select name="scale_mode"><option value="weight" ${s.scale_mode !== 'price' ? 'selected' : ''}>الوزن (غرام)</option><option value="price" ${s.scale_mode === 'price' ? 'selected' : ''}>السعر</option></select></div></div>
    <button class="btn">حفظ</button></form></div></div>
    <div class="panel"><h3>العملات وأسعار الصرف</h3><div class="body">
      <p style="color:#64748b;font-size:13px;margin-top:0">سعر الصرف = كم ${esc(s.currency)} تساوي وحدة واحدة من العملة. مثال: دولار = 3.6</p>
      <table><thead><tr><th>الرمز</th><th>الاسم</th><th>السعر</th><th></th></tr></thead><tbody>
      ${currencies.map(c => `<tr><td>${esc(c.code)} ${esc(c.symbol)}</td><td>${esc(c.name)}</td><td>${num(c.rate)}</td><td style="white-space:nowrap"><button class="btn sm sec" data-e="${esc(c.code)}">تعديل</button> <button class="btn sm danger" data-d="${esc(c.code)}">حذف</button></td></tr>`).join('') || '<tr><td class="empty" colspan="4">لا توجد عملات إضافية</td></tr>'}</tbody></table>
      <button class="btn" id="addc" style="margin-top:10px">+ عملة</button></div></div></div>`;
  $('#sf').onsubmit = guard(async e => {
    e.preventDefault();
    state.settings = await api('/settings', 'PUT', Object.fromEntries(new FormData(e.target)));
    toast('تم حفظ الإعدادات'); render();
  });
  const form = c => `<div class="row"><div class="field"><label>الرمز (USD)</label><input name="code" value="${esc(c.code || '')}" ${c.code ? 'readonly' : ''} required></div>
    <div class="field"><label>الرمز المختصر</label><input name="symbol" value="${esc(c.symbol || '')}" placeholder="$"></div></div>
    <div class="field"><label>الاسم</label><input name="name" value="${esc(c.name || '')}" required></div>
    <div class="field"><label>سعر الصرف مقابل ${esc(s.currency)}</label><input name="rate" type="number" step="0.0001" min="0.0001" value="${c.rate ?? ''}" required></div>`;
  $('#addc').onclick = () => modal('عملة جديدة', form({}), async d => { await api('/currencies', 'POST', d); toast('تم الحفظ'); render(); });
  el.querySelectorAll('[data-e]').forEach(b => b.onclick = () => { const c = currencies.find(x => x.code === b.dataset.e); modal('تعديل عملة', form(c), async d => { await api('/currencies', 'POST', d); toast('تم الحفظ'); render(); }); });
  el.querySelectorAll('[data-d]').forEach(b => b.onclick = () => confirmBox('حذف هذه العملة؟ الفواتير السابقة لن تتأثر.', async () => { await api('/currencies/' + encodeURIComponent(b.dataset.d), 'DELETE'); toast('تم الحذف'); render(); }));
};

// ---------- users ----------
const ROLE_HELP = {
  admin: 'كل الصلاحيات',
  accountant: 'التقارير والفواتير والمرتجعات والمشتريات والمصاريف والشيكات والديون',
  warehouse: 'المنتجات والمشتريات والسيريال والتحويل بين الفروع وطباعة الباركود',
  cashier: 'نقطة البيع والعملاء وعرض الفواتير وتسديد الديون',
};
pages.users = async function (el) {
  const [list, branches] = await Promise.all([api('/users'), api('/branches')]);
  const active = branches.filter(b => b.active);
  const roleSel = r => `<select name="role">${Object.entries(state.roles).map(([k, v]) => `<option value="${k}" ${k === r ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
  const branchSelect = id => `<select name="branch_id">${active.map(b => `<option value="${b.id}" ${b.id === id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>`;
  el.innerHTML = `<div class="toolbar"><button class="btn" id="add">+ مستخدم جديد</button></div>
    <div class="panel"><div class="tablewrap"><table><thead><tr><th>الاسم</th><th>اسم المستخدم</th><th>الصلاحية</th><th>الفرع</th><th>الحالة</th><th></th></tr></thead><tbody>
    ${list.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.username)}</td><td>${esc(state.roles[u.role] || u.role)}</td><td>${esc(u.branch || '')}</td>
    <td><span class="badge ${u.active ? 'green' : 'red'}">${u.active ? 'فعال' : 'معطل'}</span></td>
    <td><button class="btn sm sec" data-e="${u.id}">تعديل</button></td></tr>`).join('')}</tbody></table></div></div>
    <div class="panel"><h3>مستويات الصلاحيات</h3><div class="body">${Object.entries(state.roles).map(([k, v]) => `<p><b>${esc(v)}:</b> ${esc(ROLE_HELP[k] || '')}</p>`).join('')}</div></div>`;
  $('#add').onclick = () => modal('مستخدم جديد', `
    <div class="field"><label>الاسم</label><input name="name" required></div>
    <div class="field"><label>اسم المستخدم</label><input name="username" required></div>
    <div class="field"><label>كلمة المرور (6 أحرف على الأقل)</label><input name="password" type="password" minlength="6" required></div>
    <div class="row"><div class="field"><label>الصلاحية</label>${roleSel('cashier')}</div><div class="field"><label>الفرع</label>${branchSelect(1)}</div></div>`,
    async d => { await api('/users', 'POST', d); toast('تمت الإضافة'); render(); });
  el.onclick = e => {
    const id = e.target.dataset.e; if (!id) return;
    const u = list.find(x => x.id == id);
    modal('تعديل: ' + u.username, `
      <div class="field"><label>الاسم</label><input name="name" value="${esc(u.name)}" required></div>
      <div class="row"><div class="field"><label>الصلاحية</label>${roleSel(u.role)}</div><div class="field"><label>الفرع</label>${branchSelect(u.branch_id)}</div></div>
      <div class="field"><label>الحالة</label><select name="active"><option value="1" ${u.active ? 'selected' : ''}>فعال</option><option value="0" ${!u.active ? 'selected' : ''}>معطل</option></select></div>
      <div class="field"><label>كلمة مرور جديدة (اتركها فارغة بدون تغيير)</label><input name="password" type="password"></div>`,
      async d => {
        const body = { name: d.name, role: d.role, branch_id: Number(d.branch_id), active: Number(d.active) };
        if (d.password) body.password = d.password;
        await api('/users/' + id, 'PUT', body); toast('تم الحفظ'); render();
      });
  };
};

// ---------- branches ----------
pages.branches = async function (el) {
  const list = await api('/branches');
  el.innerHTML = `<div class="toolbar"><button class="btn" id="add">+ فرع جديد</button></div>
    <div class="panel"><div class="tablewrap"><table><thead><tr><th>#</th><th>الاسم</th><th>العنوان</th><th>الحالة</th><th></th></tr></thead><tbody>
    ${list.map(b => `<tr><td>${b.id}</td><td>${esc(b.name)}</td><td>${esc(b.address)}</td><td><span class="badge ${b.active ? 'green' : 'red'}">${b.active ? 'فعال' : 'معطل'}</span></td>
    <td><button class="btn sm sec" data-e="${b.id}">تعديل</button></td></tr>`).join('')}</tbody></table></div></div>
    <p style="color:#64748b">كل الفروع تعمل على نفس الخادم، فالبيانات متزامنة فورياً. لكل فرع مخزونه ومبيعاته ومصاريفه الخاصة، والعملاء والموردون مشتركون. استخدم "تحويل بين الفروع" لنقل البضاعة.</p>`;
  const form = b => `<div class="field"><label>اسم الفرع</label><input name="name" value="${esc(b.name || '')}" required></div>
    <div class="field"><label>العنوان</label><input name="address" value="${esc(b.address || '')}"></div>
    ${b.id ? `<div class="field"><label>الحالة</label><select name="active"><option value="1" ${b.active ? 'selected' : ''}>فعال</option><option value="0" ${!b.active ? 'selected' : ''}>معطل</option></select></div>` : ''}`;
  $('#add').onclick = () => modal('فرع جديد', form({}), async d => { await api('/branches', 'POST', d); toast('تمت الإضافة'); lastRoute = null; state.user = null; render(); });
  el.onclick = e => {
    const id = e.target.dataset.e; if (!id) return;
    const b = list.find(x => x.id == id);
    modal('تعديل فرع', form(b), async d => { await api('/branches/' + id, 'PUT', { name: d.name, address: d.address, active: Number(d.active ?? 1) }); toast('تم الحفظ'); state.user = null; render(); });
  };
};

// ---------- audit log ----------
pages.audit = async function (el) {
  const users = await api('/users');
  el.innerHTML = `<div class="toolbar"><div><label>المستخدم</label><select id="u"><option value="">الكل</option>${users.map(u => `<option value="${esc(u.username)}">${esc(u.username)}</option>`).join('')}</select></div>
    <div><label>من</label><input type="date" id="from" value="${today()}"></div><div><label>إلى</label><input type="date" id="to" value="${today()}"></div>
    <div class="grow"><label>بحث</label><input id="q" placeholder="بحث في العملية أو التفاصيل"></div><button class="btn" id="go" style="align-self:end">عرض</button></div>
    <div class="panel"><div class="tablewrap"><table><thead><tr><th>الوقت</th><th>المستخدم</th><th>الفرع</th><th>العملية</th><th>التفاصيل</th><th>النتيجة</th></tr></thead><tbody id="tb"></tbody></table></div></div>`;
  const load = guard(async () => {
    const qs = new URLSearchParams({ from: $('#from').value, to: $('#to').value, q: $('#q').value, ...($('#u').value ? { user: $('#u').value } : {}) });
    const rows = await api('/audit?' + qs);
    $('#tb').innerHTML = rows.length ? rows.map(a => `<tr><td style="white-space:nowrap">${esc(a.created_at)}</td><td>${esc(a.username)}</td><td>${esc(a.branch || '')}</td><td>${esc(a.action)}</td>
      <td class="audit-d">${esc(a.details)}</td><td>${a.status >= 400 ? `<span class="badge red">فشل ${a.status}</span>` : '<span class="badge green">نجح</span>'}</td></tr>`).join('')
      : '<tr><td class="empty" colspan="6">لا توجد سجلات</td></tr>';
  });
  $('#go').onclick = load; $('#q').onkeydown = e => { if (e.key === 'Enter') load(); };
  await load();
};
