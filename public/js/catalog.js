'use strict';
// ---------- products ----------
function barcodeSvg(text) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  JsBarcode(s, text, { format: 'CODE128', displayValue: true, fontSize: 12, height: 38, margin: 0, width: 1.6, textMargin: 1 });
  const w = parseFloat(s.getAttribute('width')), h = parseFloat(s.getAttribute('height'));
  if (w && h) s.setAttribute('viewBox', `0 0 ${w} ${h}`);
  s.removeAttribute('style');
  return s.outerHTML;
}

pages.products = async function (el) {
  const canEdit = hasPerm('products.edit'), canSer = hasPerm('serials'), canLabel = hasPerm('labels') || canEdit;
  el.innerHTML = `<div class="toolbar no-print"><input class="grow" id="q" placeholder="بحث بالاسم أو الباركود أو الفئة أو رمز الميزان">
    ${canLabel ? '<button class="btn sec" id="labels">طباعة ملصقات باركود</button>' : ''}${canEdit ? '<button class="btn" id="add">+ منتج جديد</button>' : ''}</div>
    <div class="panel"><div class="tablewrap"><table><thead><tr>${canLabel ? '<th style="width:30px"></th>' : ''}<th>#</th><th>المنتج</th><th>الفئة</th><th>الباركود</th><th>الميزان</th><th>التكلفة</th><th>السعر</th><th>الكمية</th><th>الصلاحية</th><th class="no-print"></th></tr></thead><tbody id="tb"></tbody></table></div></div>`;
  const form = p => `
    <div class="field"><label>اسم المنتج</label><input name="name" value="${esc(p.name)}" required></div>
    <div class="row"><div class="field"><label>الفئة</label><input name="category" value="${esc(p.category)}"></div>
    <div class="field"><label>الباركود</label><div style="display:flex;gap:6px"><input name="barcode" id="bc" value="${esc(p.barcode)}"><button type="button" class="btn sec sm" id="genbc" title="توليد باركود داخلي">توليد</button></div></div></div>
    <div class="row"><div class="field"><label>الوحدة الأساسية (للمخزون)</label><input name="base_unit" value="${esc(p.base_unit || 'قطعة')}" placeholder="قطعة / كيلو / لتر"></div>
    <div class="field"><label>رمز الميزان (PLU) — اختياري</label><input name="plu" value="${esc(p.plu)}" placeholder="مثال 00012"></div></div>
    <div class="row"><div class="field"><label>سعر التكلفة (للوحدة الأساسية)</label><input name="cost" type="number" step="0.0001" min="0" value="${p.cost ?? 0}"></div>
    <div class="field"><label>سعر البيع (للوحدة الأساسية)</label><input name="price" type="number" step="0.01" min="0" value="${p.price ?? 0}"></div></div>
    <div class="row"><div class="field"><label>الكمية في هذا الفرع</label><input name="qty" type="number" step="any" min="0" value="${p.qty ?? 0}" ${p.track_serial ? 'disabled' : ''}></div>
    <div class="field"><label>حد التنبيه</label><input name="min_qty" type="number" step="any" min="0" value="${p.min_qty ?? state.settings.low_stock_default ?? 5}"></div></div>
    <div class="field"><label>تاريخ الانتهاء (اختياري)</label><input name="expiry_date" type="date" value="${esc(p.expiry_date || '')}"></div>
    <label class="chk"><input type="checkbox" name="track_serial" ${p.track_serial ? 'checked' : ''}> تتبع الرقم التسلسلي (سيريال) لكل قطعة</label>
    <div id="unitsbox"><h4 style="margin:10px 0 6px">وحدات القياس الإضافية</h4>
      <p style="color:#64748b;font-size:13px;margin:0 0 6px">مثال: كرتونة = 12 وحدة أساسية، نصف كيلو = 0.5. المعامل = كم وحدة أساسية داخل الوحدة، وتُخصم من المخزون تلقائياً.</p>
      <div id="urows">${(p.units || []).map(unitRow).join('')}</div><button type="button" class="btn sec sm" id="addu">+ وحدة</button></div>`;
  function unitRow(u = {}) {
    return `<div class="urow"><input data-f="name" placeholder="الاسم" value="${esc(u.name || '')}"><input data-f="factor" type="number" step="any" min="0" placeholder="المعامل" value="${u.factor ?? ''}">
      <input data-f="price" type="number" step="0.01" min="0" placeholder="السعر" value="${u.price ?? ''}"><input data-f="barcode" placeholder="باركود الوحدة" value="${esc(u.barcode || '')}"><button type="button" class="btn sm danger" data-rm>×</button></div>`;
  }
  const collect = (d, bg) => ({
    ...d, track_serial: bg.querySelector('[name=track_serial]').checked,
    units: [...bg.querySelectorAll('.urow')].map(r => Object.fromEntries([...r.querySelectorAll('[data-f]')].map(i => [i.dataset.f, i.value]))),
  });
  const wireForm = bg => {
    const sync = () => { $('#unitsbox', bg).style.display = bg.querySelector('[name=track_serial]').checked ? 'none' : ''; };
    bg.querySelector('[name=track_serial]').onchange = sync; sync();
    $('#addu', bg).onclick = () => $('#urows', bg).insertAdjacentHTML('beforeend', unitRow());
    bg.addEventListener('click', e => { if (e.target.dataset.rm != null) e.target.closest('.urow').remove(); });
    $('#genbc', bg).onclick = guard(async () => { $('#bc', bg).value = (await api('/barcode/next')).barcode; });
  };
  let list = [];
  const draw = () => {
    $('#tb').innerHTML = list.length ? list.map(p => `<tr>${canLabel ? `<td><input type="checkbox" data-sel="${p.id}"></td>` : ''}<td>${p.id}</td><td>${esc(p.name)}${p.track_serial ? ' <span class="badge amber">سيريال</span>' : ''}${p.units.length ? ` <span class="badge green">${p.units.length} وحدات</span>` : ''}</td><td>${esc(p.category)}</td><td>${esc(p.barcode)}</td><td>${esc(p.plu)}</td>
      <td>${money(p.cost)}</td><td>${money(p.price)}</td>
      <td><span class="badge ${p.qty <= p.min_qty ? 'red' : 'green'}">${num(p.qty)}</span> <small>${esc(p.base_unit)}</small></td><td>${esc(p.expiry_date || '-')}</td>
      <td class="no-print" style="white-space:nowrap">${p.track_serial && canSer ? `<button class="btn sm sec" data-ser="${p.id}">السيريال</button> ` : ''}${canEdit ? `<button class="btn sm sec" data-e="${p.id}">تعديل</button>` : ''}
      ${isAdmin() ? ` <button class="btn sm danger" data-d="${p.id}">حذف</button>` : ''}</td></tr>`).join('')
      : `<tr><td class="empty" colspan="11">لا توجد منتجات</td></tr>`;
  };
  const load = guard(async () => { list = await api('/products?q=' + encodeURIComponent($('#q').value)); draw(); });
  let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(load, 250); };
  if (canEdit) $('#add').onclick = () => { const bg = modal('منتج جديد', form({ units: [] }), async (d, b) => { await api('/products', 'POST', collect(d, b)); toast('تمت الإضافة'); load(); }, 'حفظ', { wide: true }); wireForm(bg); };
  if (canLabel) $('#labels').onclick = () => {
    const ids = [...el.querySelectorAll('[data-sel]:checked')].map(x => Number(x.dataset.sel));
    const sel = list.filter(p => ids.includes(p.id));
    if (!sel.length) return toast('حدد المنتجات من المربعات على اليمين أولاً', true);
    const noBc = sel.filter(p => !p.barcode).length;
    modal('طباعة ملصقات باركود', `<p>${sel.length} منتج محدد${noBc ? ` — <span style="color:#dc2626">${noBc} بدون باركود سيتم تخطيها (استخدم زر "توليد" في شاشة التعديل)</span>` : ''}</p>
      <div class="row"><div class="field"><label>عدد النسخ لكل منتج</label><input name="copies" type="number" min="1" max="200" value="1"></div>
      <div class="field"><label>عرض</label><select name="show"><option value="p">الاسم والسعر</option><option value="n">الاسم فقط</option></select></div></div>`, d => {
      const copies = Math.min(Math.max(Number(d.copies) || 1, 1), 200);
      const one = p => `<div class="label"><small>${esc(state.settings.store_name)}</small><b>${esc(p.name)}</b>${barcodeSvg(p.barcode)}${d.show === 'p' ? `<span class="pr">${money(p.price)}</span>` : ''}</div>`;
      const html = sel.filter(p => p.barcode).flatMap(p => Array.from({ length: copies }, () => one(p))).join('');
      if (!html) throw new Error('لا يوجد منتج بباركود');
      printHtml(`<div class="labels">${html}</div>`, 'ملصقات'); track('طباعة ملصقات باركود', `${sel.length} منتج × ${copies}`);
    }, 'طباعة');
  };
  $('#tb').onclick = guard(async e => {
    const { e: ed, d: del, ser } = e.target.dataset;
    if (ed) { const p = list.find(x => x.id == ed); const bg = modal('تعديل منتج', form(p), async (d, b) => { await api('/products/' + ed, 'PUT', collect(d, b)); toast('تم الحفظ'); load(); }, 'حفظ', { wide: true }); wireForm(bg); }
    if (del) confirmBox('حذف هذا المنتج؟', async () => { await api('/products/' + del, 'DELETE'); toast('تم الحذف'); load(); });
    if (ser) {
      const p = list.find(x => x.id == ser), cur = await api(`/products/${ser}/serials`);
      modal('السيريال: ' + p.name, `<p>المتوفر في هذا الفرع: <b>${cur.length}</b></p>
        <div class="field"><label>إضافة أرقام جديدة (سطر لكل رقم أو افصل بمسافة)</label><textarea name="serials" rows="4" placeholder="SN001&#10;SN002"></textarea></div>
        <details><summary>عرض المتوفر</summary><div class="serlist">${cur.map(s => `<div class="serrow">${esc(s.serial)}</div>`).join('') || '—'}</div></details>`,
        async d => { if (!String(d.serials || '').trim()) throw new Error('أدخل رقماً واحداً على الأقل'); const r = await api(`/products/${ser}/serials`, 'POST', { serials: d.serials }); toast(`أُضيف ${r.added} رقم`); load(); }, 'إضافة');
    }
  });
  await load();
};

// ---------- customers ----------
function debtReminderText(c) {
  return `السلام عليكم ${c.name}،\nتذكير ودّي: المتبقي عليكم في ${state.settings.store_name} هو ${money(c.debt)}.\nنرجو التكرّم بالتسديد، وشكراً لكم.`;
}
async function statement(id) {
  const d = await api(`/customers/${id}/statement`);
  const c = d.customer;
  const bg = modal('كشف حساب: ' + c.name, `
    <p>الدين الحالي: <b style="color:${c.debt > 0.001 ? '#dc2626' : '#16a34a'}">${money(c.debt)}</b> ${c.debt > 0.001 && hasPerm('debts') ? '<button type="button" class="btn sm ok" id="wa">تذكير عبر واتساب</button>' : ''}</p>
    <h4>الفواتير</h4><table><thead><tr><th>#</th><th>التاريخ</th><th>الإجمالي</th><th>المدفوع</th></tr></thead><tbody>
    ${d.sales.map(s => `<tr><td>${s.id}</td><td>${esc(s.created_at)}</td><td>${money(s.total)}</td><td>${money(s.paid)}</td></tr>`).join('') || '<tr><td class="empty" colspan="4">لا يوجد</td></tr>'}</tbody></table>
    <h4>الدفعات</h4><table><thead><tr><th>التاريخ</th><th>المبلغ</th><th>ملاحظة</th></tr></thead><tbody>
    ${d.payments.map(p => `<tr><td>${esc(p.created_at)}</td><td>${money(p.amount)}${p.currency ? ` <small>(${num(p.foreign_amount)} ${esc(p.currency)})</small>` : ''}</td><td>${esc(p.note)}</td></tr>`).join('') || '<tr><td class="empty" colspan="3">لا يوجد</td></tr>'}</tbody></table>`, null, '', { wide: true, noFocus: true });
  const wa = $('#wa', bg); if (wa) wa.onclick = () => waSend(c.phone, debtReminderText(c), 'تذكير دين ' + c.name);
}
pages.customers = async function (el) {
  el.innerHTML = `<div class="toolbar"><input class="grow" id="q" placeholder="بحث بالاسم أو الهاتف"><button class="btn" id="add">+ عميل جديد</button></div>
    <div class="panel"><div class="tablewrap"><table><thead><tr><th>#</th><th>الاسم</th><th>الهاتف</th><th>العنوان</th><th>الدين</th><th></th></tr></thead><tbody id="tb"></tbody></table></div></div>`;
  const form = c => `<div class="field"><label>الاسم</label><input name="name" value="${esc(c.name)}" required></div>
    <div class="field"><label>الهاتف</label><input name="phone" value="${esc(c.phone)}"></div>
    <div class="field"><label>العنوان</label><input name="address" value="${esc(c.address)}"></div>`;
  let list = [];
  const draw = () => {
    $('#tb').innerHTML = list.length ? list.map(c => `<tr><td>${c.id}</td><td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td>${esc(c.address)}</td>
      <td>${c.debt > 0.001 ? `<span class="badge red">${money(c.debt)}</span>` : '<span class="badge green">لا يوجد</span>'}</td>
      <td style="white-space:nowrap"><button class="btn sm sec" data-s="${c.id}">كشف حساب</button> <button class="btn sm sec" data-e="${c.id}">تعديل</button>
      ${isAdmin() ? ` <button class="btn sm danger" data-d="${c.id}">حذف</button>` : ''}</td></tr>`).join('')
      : '<tr><td class="empty" colspan="6">لا يوجد عملاء</td></tr>';
  };
  const load = guard(async () => { list = await api('/customers?q=' + encodeURIComponent($('#q').value)); draw(); });
  let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(load, 250); };
  $('#add').onclick = () => modal('عميل جديد', form({}), async d => { await api('/customers', 'POST', d); toast('تمت الإضافة'); load(); });
  $('#tb').onclick = guard(async e => {
    const { e: ed, d: del, s } = e.target.dataset;
    if (ed) { const c = list.find(x => x.id == ed); modal('تعديل عميل', form(c), async d => { await api('/customers/' + ed, 'PUT', d); toast('تم الحفظ'); load(); }); }
    if (del) confirmBox('حذف هذا العميل؟', async () => { await api('/customers/' + del, 'DELETE'); toast('تم الحذف'); load(); });
    if (s) statement(s);
  });
  await load();
};

// ---------- serial lookup ----------
pages.serials = async function (el) {
  const EV = { received: 'استلام', sold: 'بيع', returned: 'مرتجع', transferred: 'تحويل' };
  const ST = { in_stock: ['متوفر', 'green'], sold: ['مباع', 'amber'] };
  el.innerHTML = `<div class="toolbar"><input class="grow" id="q" placeholder="اكتب أو امسح رقم السيريال" autofocus></div><div id="res"></div>`;
  const run = guard(async () => {
    const q = $('#q').value.trim(); if (!q) { $('#res').innerHTML = ''; return; }
    const rows = await api('/serials/lookup?q=' + encodeURIComponent(q));
    $('#res').innerHTML = rows.length ? rows.map(r => `<div class="panel"><div class="body">
      <b>${esc(r.serial)}</b> — ${esc(r.product)} <span class="badge ${(ST[r.status] || ['', 'amber'])[1]}">${esc((ST[r.status] || [r.status])[0])}</span>
      <div style="color:#64748b;margin:6px 0">الفرع: ${esc(r.branch || '')}${r.sale_id ? ` · فاتورة #${r.sale_id} للعميل ${esc(r.customer)} (${esc(r.sale_date)})` : ''}</div>
      <table><thead><tr><th>الحركة</th><th>الفرع</th><th>التاريخ</th><th>ملاحظة</th></tr></thead><tbody>
      ${r.log.map(l => `<tr><td>${esc(EV[l.event] || l.event)}</td><td>${esc(l.branch || '')}</td><td>${esc(l.created_at)}</td><td>${esc(l.note)}</td></tr>`).join('')}</tbody></table></div></div>`).join('')
      : '<p style="color:#64748b">لا توجد نتائج</p>';
  });
  let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(run, 300); };
};
