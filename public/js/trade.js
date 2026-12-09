'use strict';
const canWide = () => hasPerm('reports');
const branchSel = () => canWide() ? `<div><label>الفرع</label><select id="br"><option value="all">كل الفروع</option>${state.branches.map(b => `<option value="${b.id}" ${b.id === state.branch.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>` : '';
const brParam = () => $('#br') ? `branch=${$('#br').value}` : '';
const monthStart = () => today().slice(0, 8) + '01';
const partyOptions = list => list.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('');

// ---------- dashboard ----------
pages.dashboard = async function (el) {
  const d = await api('/dashboard');
  const card = (cls, n, l, icon) => `<div class="stat ${cls}"><div><div class="num">${n}</div><div class="lbl">${l}</div></div>${ICONS[icon]}</div>`;
  el.innerHTML = `
    <div class="stats">
      ${card('g-blue', num(d.total_products), 'إجمالي المنتجات', 'box')}
      ${card('g-green', money(d.sales_today), 'مبيعات اليوم (هذا الفرع)', 'coin')}
      ${card('g-cyan', num(d.total_customers), 'إجمالي العملاء', 'users')}
      ${card('g-amber', num(d.low_stock_count), 'منتجات منخفضة المخزون', 'warn')}
      ${card('g-purple', num(d.debts_count), 'الديون النشطة', 'wallet')}
      ${card('g-orange', num(d.expiring_count), 'منتجات وشيكة الانتهاء', 'clock')}
      ${hasPerm('cheques') ? card('g-rose', num(d.cheques_due), 'شيكات مستحقة خلال 7 أيام', 'cheque') : ''}
    </div>
    <div class="grid2">
      <div class="panel"><h3>آخر المبيعات</h3><div class="tablewrap"><table>
        <thead><tr><th>#</th><th>العميل</th><th>التاريخ</th><th>الإجمالي</th></tr></thead>
        <tbody>${d.recent_sales.length ? d.recent_sales.map(s => `<tr><td>${s.id}</td><td>${esc(s.customer)}</td><td>${esc(s.created_at)}</td><td>${money(s.total)}</td></tr>`).join('')
      : '<tr><td class="empty" colspan="4">لا توجد مبيعات بعد</td></tr>'}</tbody></table></div></div>
      <div class="panel"><h3>منتجات منخفضة المخزون</h3><div class="tablewrap"><table>
        <thead><tr><th>#</th><th>المنتج</th><th>الفئة</th><th>الكمية</th></tr></thead>
        <tbody>${d.low_stock.length ? d.low_stock.map(p => `<tr><td>${p.id}</td><td>${esc(p.name)}</td><td>${esc(p.category)}</td><td><span class="badge red">${num(p.qty)}</span></td></tr>`).join('')
      : '<tr><td class="empty" colspan="4">جميع المنتجات متوفرة</td></tr>'}</tbody></table></div></div>
    </div>
    <div class="panel"><h3>إحصائيات سريعة</h3><div class="quick">
      <div><b style="color:#2563eb">${num(d.total_invoices)}</b><span>إجمالي الفواتير</span></div>
      <div><b style="color:#15803d">${money(d.total_revenue)}</b><span>إجمالي الإيرادات</span></div>
      <div><b style="color:#06b6d4">${num(d.invoices_today)}</b><span>فواتير اليوم</span></div>
      <div><b style="color:#7c3aed">${money(d.debts_total)}</b><span>المتبقي من الديون</span></div>
    </div></div>`;
};

// ---------- invoices & returns ----------
pages.invoices = async function (el) {
  const canRet = hasPerm('returns');
  el.innerHTML = `<div class="toolbar"><div><label>من</label><input type="date" id="from" value="${monthStart()}"></div>
    <div><label>إلى</label><input type="date" id="to" value="${today()}"></div>${branchSel()}<button class="btn" id="go" style="align-self:end">عرض</button></div>
    <div class="panel"><h3>الفواتير</h3><div class="tablewrap"><table><thead><tr><th>#</th><th>الفرع</th><th>العميل</th><th>التاريخ</th><th>الإجمالي</th><th>المدفوع</th><th>الكاشير</th><th></th></tr></thead><tbody id="tb"></tbody></table></div></div>
    ${canRet ? `<div class="panel"><h3>المرتجعات</h3><div class="tablewrap"><table><thead><tr><th>#</th><th>فاتورة</th><th>العميل</th><th>التاريخ</th><th>المبلغ</th><th>خصم من الدين</th><th>استرجاع نقدي</th></tr></thead><tbody id="rt"></tbody></table></div></div>` : ''}`;
  const load = guard(async () => {
    const bp = brParam();
    const [sales, rets] = await Promise.all([api(`/sales?from=${$('#from').value}&to=${$('#to').value}&${bp}`), canRet ? api('/returns?' + bp) : []]);
    $('#tb').innerHTML = sales.length ? sales.map(s => `<tr><td>${s.id}${s.offline ? ' <span class="badge amber" title="بيع بدون اتصال">أوفلاين</span>' : ''}</td><td>${esc(s.branch || '')}</td><td>${esc(s.customer)}</td><td>${esc(s.created_at)}</td><td>${money(s.total)}</td>
      <td>${s.paid < s.total ? `<span class="badge amber">${money(s.paid)}</span>` : money(s.paid)}</td><td>${esc(s.cashier || '')}</td>
      <td style="white-space:nowrap"><button class="btn sm sec" data-v="${s.id}">عرض</button>${canRet ? ` <button class="btn sm danger" data-r="${s.id}">إرجاع</button>` : ''}</td></tr>`).join('')
      : '<tr><td class="empty" colspan="8">لا توجد فواتير</td></tr>';
    if (canRet) $('#rt').innerHTML = rets.length ? rets.map(r => `<tr><td>${r.id}</td><td>${r.sale_id}</td><td>${esc(r.customer)}</td><td>${esc(r.created_at)}</td>
      <td>${money(r.total)}</td><td>${money(r.debt_reduction)}</td><td>${money(r.cash_refund)}</td></tr>`).join('')
      : '<tr><td class="empty" colspan="7">لا توجد مرتجعات</td></tr>';
  });
  $('#go').onclick = load;
  el.onclick = guard(async e => {
    const { v, r } = e.target.dataset;
    if (v) showReceiptById(v);
    if (r) {
      const st = await api(`/sales/${r}/returnable`);
      if (!st.items.some(i => i.returnable > 0)) throw new Error('تم إرجاع كل أصناف هذه الفاتورة');
      modal('إرجاع من فاتورة #' + r, `<table><thead><tr><th>الصنف</th><th>السعر</th><th>المتاح</th><th>الإرجاع</th></tr></thead><tbody>
        ${st.items.map(i => `<tr><td>${esc(i.name)} <small>${esc(i.unit || '')}</small></td><td>${money(i.price)}</td><td>${num(i.returnable)}</td>
        <td>${i.sold_serials.length ? i.sold_serials.map(s => `<label class="serrow"><input type="checkbox" data-sn="${i.id}" value="${esc(s)}"> ${esc(s)}</label>`).join('')
          : `<input name="q${i.id}" type="number" min="0" max="${i.returnable}" step="any" value="0" ${i.returnable > 0 ? '' : 'disabled'} style="width:80px">`}</td></tr>`).join('')}</tbody></table>
        <p style="color:#64748b;font-size:13px">إذا كانت الفاتورة آجلة، يُخصم المبلغ من دين العميل أولاً والباقي يُرجع نقداً.</p>`,
        async (d, bg) => {
          const items = st.items.map(i => {
            if (i.sold_serials.length) { const s = [...bg.querySelectorAll(`[data-sn="${i.id}"]:checked`)].map(x => x.value); return { sale_item_id: i.id, qty: s.length, serials: s }; }
            return { sale_item_id: i.id, qty: Number(d['q' + i.id] || 0) };
          }).filter(i => i.qty > 0);
          const res = await api('/returns', 'POST', { sale_id: Number(r), items });
          toast(`تم الإرجاع: ${money(res.total)} (من الدين ${money(res.debt_reduction)} / نقداً ${money(res.cash_refund)})`);
          load();
        }, 'تأكيد الإرجاع', { wide: true });
    }
  });
  await load();
};

// ---------- debts ----------
pages.debts = async function (el) {
  const [list, currencies] = await Promise.all([api('/debts'), api('/currencies')]);
  el.innerHTML = `<div class="panel"><div class="tablewrap"><table><thead><tr><th>العميل</th><th>الهاتف</th><th>إجمالي المشتريات الآجلة</th><th>المسدد</th><th>المتبقي</th><th></th></tr></thead><tbody>
    ${list.map(c => `<tr><td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td>${money(c.owed)}</td><td>${money(c.repaid)}</td><td><span class="badge red">${money(c.debt)}</span></td>
    <td style="white-space:nowrap"><button class="btn sm ok" data-p="${c.id}">تسديد دفعة</button> <button class="btn sm sec" data-s="${c.id}">كشف</button> <button class="btn sm sec" data-w="${c.id}">واتساب</button></td></tr>`).join('')
      || '<tr><td class="empty" colspan="6">لا توجد ديون نشطة</td></tr>'}</tbody></table></div></div>`;
  el.onclick = e => {
    const { p, s, w } = e.target.dataset;
    if (s) guard(statement)(s);
    if (w) { const c = list.find(x => x.id == w); waSend(c.phone, debtReminderText(c), 'تذكير دين ' + c.name); }
    if (p) {
      const c = list.find(x => x.id == p);
      const bg = modal('تسديد دفعة - ' + c.name, `<p>الدين الحالي: <b>${money(c.debt)}</b></p>
        <div class="row"><div class="field"><label>العملة</label><select name="currency"><option value="">${esc(cur())}</option>${currencies.map(x => `<option value="${esc(x.code)}">${esc(x.code)}</option>`).join('')}</select></div>
        <div class="field"><label>المبلغ</label><input name="amount" type="number" step="0.01" min="0.01" value="${c.debt}" required></div></div>
        <div class="field"><label>ملاحظة</label><input name="note"></div>`,
        async d => { const r = await api(`/customers/${p}/payments`, 'POST', { amount: d.amount, currency: d.currency, note: d.note }); toast(`تم تسجيل الدفعة (${money(r.paid)})`); render(); });
      $('[name=currency]', bg).onchange = ev => {
        const x = currencies.find(k => k.code === ev.target.value);
        $('[name=amount]', bg).value = x ? Math.ceil((c.debt / x.rate) * 100) / 100 : c.debt;
      };
    }
  };
};

// ---------- cheques ----------
pages.cheques = async function (el) {
  const [customers, suppliers, currencies] = await Promise.all([api('/customers'), hasPerm('suppliers') ? api('/suppliers') : [], api('/currencies')]);
  el.innerHTML = `<div class="toolbar"><div><label>النوع</label><select id="fd"><option value="">الكل</option><option value="in">وارد (من عميل)</option><option value="out">صادر (لمورد)</option></select></div>
    <div><label>الحالة</label><select id="fs"><option value="pending">قيد الانتظار</option><option value="">الكل</option><option value="cashed">تم الصرف</option><option value="returned">مرتجع</option></select></div>
    <span style="flex:1"></span><button class="btn" id="add">+ شيك جديد</button></div>
    <div class="panel"><div class="tablewrap"><table><thead><tr><th>#</th><th>النوع</th><th>الرقم</th><th>البنك</th><th>الجهة</th><th>المبلغ</th><th>الاستحقاق</th><th>الحالة</th><th></th></tr></thead><tbody id="tb"></tbody></table></div></div>`;
  const form = c => `<div class="row"><div class="field"><label>نوع الشيك</label><select name="direction"><option value="in" ${c.direction === 'in' ? 'selected' : ''}>وارد (استلمناه)</option><option value="out" ${c.direction === 'out' ? 'selected' : ''}>صادر (أعطيناه)</option></select></div>
    <div class="field"><label>رقم الشيك</label><input name="number" value="${esc(c.number)}" required></div></div>
    <div class="row"><div class="field"><label>البنك</label><input name="bank" value="${esc(c.bank)}"></div><div class="field"><label>الجهة</label><select name="party_type" id="pt"><option value="customer">عميل</option><option value="supplier">مورد</option><option value="other">أخرى</option></select></div></div>
    <div class="field" id="pbox"></div>
    <div class="row"><div class="field"><label>المبلغ</label><input name="amount" type="number" step="0.01" min="0.01" value="${c.amount ?? ''}" required></div>
    <div class="field"><label>العملة</label><select name="currency"><option value="">${esc(cur())}</option>${currencies.map(x => `<option value="${esc(x.code)}" ${x.code === c.currency ? 'selected' : ''}>${esc(x.code)}</option>`).join('')}</select></div></div>
    <div class="field"><label>تاريخ الاستحقاق</label><input name="due_date" type="date" value="${esc(c.due_date || today())}" required></div>
    <div class="field"><label>ملاحظة</label><input name="note" value="${esc(c.note)}"></div>`;
  const wire = (bg, c) => {
    const draw = () => {
      const t = $('#pt', bg).value;
      $('#pbox', bg).innerHTML = t === 'other' ? `<label>اسم الجهة</label><input name="party_name" value="${esc(c.party_name || '')}">`
        : `<label>${t === 'customer' ? 'العميل' : 'المورد'}</label><select name="party_id">${partyOptions(t === 'customer' ? customers : suppliers)}</select>`;
      const sel = $('[name=party_id]', bg); if (sel && c.party_id && c.party_type === t) sel.value = c.party_id;
    };
    $('#pt', bg).value = c.party_type || 'customer'; $('#pt', bg).onchange = draw; draw();
  };
  let list = [];
  const draw = () => {
    const t0 = today(), soon = new Date(Date.now() + 7 * 864e5).toLocaleDateString('sv');
    $('#tb').innerHTML = list.length ? list.map(c => {
      const st = c.status === 'cashed' ? '<span class="badge green">تم الصرف</span>' : c.status === 'returned' ? '<span class="badge red">مرتجع</span>'
        : c.due_date < t0 ? '<span class="badge red">متأخر</span>' : c.due_date <= soon ? '<span class="badge amber">قريب الاستحقاق</span>' : '<span class="badge">قيد الانتظار</span>';
      return `<tr><td>${c.id}</td><td>${c.direction === 'in' ? 'وارد' : 'صادر'}</td><td>${esc(c.number)}</td><td>${esc(c.bank)}</td><td>${esc(c.party_name)}</td>
      <td>${num(c.amount)} ${esc(c.currency || cur())}</td><td>${esc(c.due_date)}</td><td>${st}${c.status === 'cashed' && c.applied ? `<br><small>سُدّد من الحساب: ${money(c.applied)}</small>` : ''}</td>
      <td style="white-space:nowrap">${c.status === 'pending' ? `<button class="btn sm ok" data-c="${c.id}">صرف</button> <button class="btn sm sec" data-rt="${c.id}">مرتجع</button> <button class="btn sm sec" data-e="${c.id}">تعديل</button>` : ''}
      ${isAdmin() && c.status === 'pending' ? ` <button class="btn sm danger" data-d="${c.id}">حذف</button>` : ''}</td></tr>`;
    }).join('') : '<tr><td class="empty" colspan="9">لا توجد شيكات</td></tr>';
  };
  const load = guard(async () => { list = await api(`/cheques?status=${$('#fs').value}&direction=${$('#fd').value}`); draw(); });
  $('#fs').onchange = load; $('#fd').onchange = load;
  $('#add').onclick = () => { const c = {}; const bg = modal('شيك جديد', form(c), async d => { await api('/cheques', 'POST', d); toast('تمت الإضافة'); load(); }); wire(bg, c); };
  $('#tb').onclick = guard(async e => {
    const { c: cash, rt, e: ed, d: del } = e.target.dataset;
    if (cash) confirmBox('تأكيد صرف الشيك؟ سيُخصم تلقائياً من دين العميل أو مستحق المورد إن وُجد.', async () => { const r = await api(`/cheques/${cash}/cash`, 'POST'); toast(r.applied ? `تم الصرف وسُدّد ${money(r.applied)} من الحساب` : 'تم الصرف'); load(); });
    if (rt) confirmBox('تسجيل الشيك كمرتجع (لم يُصرف)؟', async () => { await api(`/cheques/${rt}/return`, 'POST'); toast('تم'); load(); });
    if (del) confirmBox('حذف هذا الشيك؟', async () => { await api('/cheques/' + del, 'DELETE'); toast('تم الحذف'); load(); });
    if (ed) { const c = list.find(x => x.id == ed); const bg = modal('تعديل شيك', form(c), async d => { await api('/cheques/' + ed, 'PUT', d); toast('تم الحفظ'); load(); }); wire(bg, c); }
  });
  await load();
};

// ---------- expenses ----------
pages.expenses = async function (el) {
  el.innerHTML = `<div class="toolbar"><div><label>من</label><input type="date" id="from" value="${monthStart()}"></div>
    <div><label>إلى</label><input type="date" id="to" value="${today()}"></div>${branchSel()}<button class="btn" id="go" style="align-self:end">عرض</button>
    <span style="flex:1"></span><button class="btn" id="add" style="align-self:end">+ مصروف جديد</button></div>
    <div class="panel"><div class="tablewrap"><table><thead><tr><th>#</th><th>الفرع</th><th>البيان</th><th>التصنيف</th><th>التاريخ</th><th>المبلغ</th><th></th></tr></thead><tbody id="tb"></tbody></table></div></div>`;
  const load = guard(async () => {
    const d = await api(`/expenses?from=${$('#from').value}&to=${$('#to').value}&${brParam()}`);
    $('#tb').innerHTML = d.rows.length ? d.rows.map(r => `<tr><td>${r.id}</td><td>${esc(r.branch || '')}</td><td>${esc(r.title)}</td><td>${esc(r.category)}</td><td>${esc(r.created_at)}</td><td>${money(r.amount)}</td>
      <td>${isAdmin() ? `<button class="btn sm danger" data-d="${r.id}">حذف</button>` : ''}</td></tr>`).join('')
      + `<tr><td colspan="5"><b>الإجمالي</b></td><td colspan="2"><b>${money(d.total)}</b></td></tr>`
      : '<tr><td class="empty" colspan="7">لا توجد مصاريف</td></tr>';
  });
  $('#go').onclick = load;
  $('#add').onclick = () => modal('مصروف جديد', `<div class="field"><label>البيان</label><input name="title" required></div>
    <div class="row"><div class="field"><label>المبلغ</label><input name="amount" type="number" step="0.01" min="0.01" required></div>
    <div class="field"><label>التصنيف</label><input name="category" list="ecat"><datalist id="ecat"><option>إيجار<option>كهرباء<option>رواتب<option>نقل<option>أخرى</datalist></div></div>`,
    async d => { await api('/expenses', 'POST', d); toast('تمت الإضافة'); load(); });
  $('#tb').onclick = e => { const id = e.target.dataset.d; if (id) confirmBox('حذف هذا المصروف؟', async () => { await api('/expenses/' + id, 'DELETE'); toast('تم الحذف'); load(); }); };
  await load();
};

// ---------- suppliers ----------
pages.suppliers = async function (el) {
  el.innerHTML = `<div class="toolbar"><button class="btn" id="add">+ مورد جديد</button></div>
    <div class="panel"><div class="tablewrap"><table><thead><tr><th>#</th><th>الاسم</th><th>الهاتف</th><th>العنوان</th><th>المستحق له</th><th></th></tr></thead><tbody id="tb"></tbody></table></div></div>`;
  const form = c => `<div class="field"><label>الاسم</label><input name="name" value="${esc(c.name)}" required></div>
    <div class="field"><label>الهاتف</label><input name="phone" value="${esc(c.phone)}"></div><div class="field"><label>العنوان</label><input name="address" value="${esc(c.address)}"></div>`;
  let list = [];
  const load = guard(async () => {
    list = await api('/suppliers');
    $('#tb').innerHTML = list.length ? list.map(c => `<tr><td>${c.id}</td><td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td>${esc(c.address)}</td>
      <td>${c.balance > 0.001 ? `<span class="badge red">${money(c.balance)}</span>` : '<span class="badge green">لا يوجد</span>'}</td>
      <td style="white-space:nowrap">${c.balance > 0.001 ? `<button class="btn sm ok" data-p="${c.id}">تسديد</button> ` : ''}<button class="btn sm sec" data-s="${c.id}">كشف</button>
      <button class="btn sm sec" data-e="${c.id}">تعديل</button>${isAdmin() ? ` <button class="btn sm danger" data-d="${c.id}">حذف</button>` : ''}</td></tr>`).join('')
      : '<tr><td class="empty" colspan="6">لا يوجد موردين</td></tr>';
  });
  $('#add').onclick = () => modal('مورد جديد', form({}), async d => { await api('/suppliers', 'POST', d); toast('تمت الإضافة'); load(); });
  $('#tb').onclick = guard(async e => {
    const { e: ed, d: del, s, p } = e.target.dataset;
    if (ed) { const c = list.find(x => x.id == ed); modal('تعديل مورد', form(c), async d => { await api('/suppliers/' + ed, 'PUT', d); toast('تم الحفظ'); load(); }); }
    if (del) confirmBox('حذف هذا المورد؟', async () => { await api('/suppliers/' + del, 'DELETE'); toast('تم الحذف'); load(); });
    if (s) {
      const d = await api(`/suppliers/${s}/statement`);
      modal('كشف حساب: ' + d.supplier.name, `<p>المستحق: <b>${money(d.supplier.balance)}</b></p><h4>فواتير الشراء</h4>
        <table><thead><tr><th>#</th><th>التاريخ</th><th>الإجمالي</th><th>المدفوع</th></tr></thead><tbody>${d.purchases.map(x => `<tr><td>${x.id}</td><td>${esc(x.created_at)}</td><td>${money(x.total)}</td><td>${money(x.paid)}</td></tr>`).join('') || '<tr><td class="empty" colspan="4">لا يوجد</td></tr>'}</tbody></table>
        <h4>الدفعات</h4><table><thead><tr><th>التاريخ</th><th>المبلغ</th><th>ملاحظة</th></tr></thead><tbody>${d.payments.map(x => `<tr><td>${esc(x.created_at)}</td><td>${money(x.amount)}</td><td>${esc(x.note)}</td></tr>`).join('') || '<tr><td class="empty" colspan="3">لا يوجد</td></tr>'}</tbody></table>`, null, '', { wide: true, noFocus: true });
    }
    if (p) {
      const c = list.find(x => x.id == p);
      modal('تسديد للمورد - ' + c.name, `<p>المستحق: <b>${money(c.balance)}</b></p><div class="field"><label>المبلغ</label><input name="amount" type="number" step="0.01" min="0.01" max="${c.balance}" value="${c.balance}" required></div>
        <div class="field"><label>ملاحظة</label><input name="note"></div>`, async d => { await api(`/suppliers/${p}/payments`, 'POST', d); toast('تم تسجيل الدفعة'); load(); });
    }
  });
  await load();
};

// ---------- purchases ----------
pages.purchases = async function (el) {
  const [products, suppliers, list] = await Promise.all([api('/products'), api('/suppliers'), api('/purchases?' + (canWide() ? 'branch=' + state.branch.id : ''))]);
  const byId = new Map(products.map(p => [p.id, p]));
  const unitsOf = p => [{ name: p.base_unit, factor: 1 }, ...p.units];
  let lines = [];
  el.innerHTML = `<div class="toolbar"><button class="btn" id="new">+ فاتورة شراء جديدة</button></div>
    <div class="panel"><div class="tablewrap"><table><thead><tr><th>#</th><th>الفرع</th><th>المورد</th><th>التاريخ</th><th>الإجمالي</th><th>المدفوع</th><th></th></tr></thead><tbody>
    ${list.map(p => `<tr><td>${p.id}</td><td>${esc(p.branch || '')}</td><td>${esc(p.supplier)}</td><td>${esc(p.created_at)}</td><td>${money(p.total)}</td><td>${p.paid < p.total ? `<span class="badge amber">${money(p.paid)}</span>` : money(p.paid)}</td>
    <td><button class="btn sm sec" data-v="${p.id}">عرض</button></td></tr>`).join('') || '<tr><td class="empty" colspan="7">لا توجد فواتير شراء</td></tr>'}</tbody></table></div></div>`;
  el.onclick = guard(async e => {
    const v = e.target.dataset.v; if (!v) return;
    const p = await api('/purchases/' + v);
    modal(`فاتورة شراء #${p.id} - ${p.supplier}`, `<table><thead><tr><th>الصنف</th><th>الكمية</th><th>التكلفة</th><th>المجموع</th></tr></thead><tbody>
      ${p.items.map(i => `<tr><td>${esc(i.name)}</td><td>${num(i.qty)} ${esc(i.unit || '')}</td><td>${money(i.cost)}</td><td>${money(i.qty * i.cost)}</td></tr>`).join('')}</tbody></table>
      ${p.serials.length ? `<p><b>السيريال:</b> ${esc(p.serials.map(s => s.serial).join('، '))}</p>` : ''}
      <p>الإجمالي: <b>${money(p.total)}</b> — المدفوع: <b>${money(p.paid)}</b></p>`, null, '', { noFocus: true });
  });
  $('#new').onclick = () => {
    if (!suppliers.length) return toast('أضف مورداً أولاً من شاشة الموردين', true);
    if (!products.length) return toast('أضف منتجات أولاً', true);
    const mk = p => ({ pid: p.id, unit: p.base_unit, qty: 1, cost: p.cost, serials: '' });
    lines = [mk(products[0])];
    const bg = modal('فاتورة شراء جديدة (للفرع: ' + state.branch.name + ')', `
      <div class="field"><label>المورد</label><select name="supplier_id">${partyOptions(suppliers)}</select></div>
      <div id="pl"></div><button type="button" class="btn sec sm" id="addl">+ صنف</button>
      <div class="field" style="margin-top:12px"><label>المدفوع (اتركه فارغاً للدفع الكامل)</label><input name="paid" type="number" step="0.01" min="0"></div>
      <p>الإجمالي: <b id="pt"></b></p>`, async d => {
      const items = lines.map(l => {
        const p = byId.get(l.pid), serials = p.track_serial ? l.serials.split(/[\s,;]+/).filter(Boolean) : undefined;
        return { product_id: l.pid, qty: p.track_serial ? serials.length : l.qty, unit: l.unit, cost: l.cost, ...(p.track_serial ? { serials } : {}) };
      });
      const r = await api('/purchases', 'POST', { supplier_id: Number(d.supplier_id), items, paid: d.paid === '' ? null : Number(d.paid) });
      toast(`تم حفظ الفاتورة، المتبقي للمورد ${money(r.balance)}`); render();
    }, 'حفظ وإضافة للمخزون', { wide: true });
    const drawL = () => {
      $('#pl', bg).innerHTML = lines.map((l, i) => {
        const p = byId.get(l.pid);
        return `<div class="pline"><div class="cart-line"><select data-p="${i}" style="flex:2">${products.map(x => `<option value="${x.id}" ${x.id === l.pid ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
          ${p.track_serial ? '' : `<select data-un="${i}">${unitsOf(p).map(u => `<option ${u.name === l.unit ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>`}
          <input type="number" min="0.001" step="any" value="${p.track_serial ? l.serials.split(/[\s,;]+/).filter(Boolean).length : l.qty}" data-q="${i}" title="الكمية" ${p.track_serial ? 'readonly' : ''}>
          <input type="number" min="0" step="0.01" value="${l.cost}" data-c="${i}" title="تكلفة الوحدة"><button type="button" class="btn sm danger" data-r="${i}">×</button></div>
          ${p.track_serial ? `<textarea data-s="${i}" rows="2" placeholder="أرقام السيريال (واحد لكل سطر)">${esc(l.serials)}</textarea>` : ''}</div>`;
      }).join('');
      $('#pt', bg).textContent = money(lines.reduce((a, l) => { const p = byId.get(l.pid); return a + (p.track_serial ? l.serials.split(/[\s,;]+/).filter(Boolean).length : l.qty) * l.cost; }, 0));
    };
    const pl = $('#pl', bg);
    pl.onchange = e => {
      const t = e.target.dataset;
      if (t.p != null) { Object.assign(lines[t.p], mk(byId.get(Number(e.target.value)))); }
      if (t.un != null) { const l = lines[t.un], p = byId.get(l.pid), u = unitsOf(p).find(x => x.name === e.target.value); l.unit = u.name; l.cost = Math.round(p.cost * u.factor * 10000) / 10000; }
      if (t.q != null) lines[t.q].qty = Number(e.target.value) || 0;
      if (t.c != null) lines[t.c].cost = Number(e.target.value) || 0;
      drawL();
    };
    pl.oninput = e => { if (e.target.dataset.s != null) { lines[e.target.dataset.s].serials = e.target.value; const l = lines[e.target.dataset.s]; pl.querySelector(`[data-q="${e.target.dataset.s}"]`).value = l.serials.split(/[\s,;]+/).filter(Boolean).length; $('#pt', bg).textContent = money(lines.reduce((a, x) => { const p = byId.get(x.pid); return a + (p.track_serial ? x.serials.split(/[\s,;]+/).filter(Boolean).length : x.qty) * x.cost; }, 0)); } };
    pl.onclick = e => { const i = e.target.dataset.r; if (i != null && lines.length > 1) { lines.splice(i, 1); drawL(); } };
    $('#addl', bg).onclick = () => { lines.push(mk(products[0])); drawL(); };
    drawL();
  };
};

// ---------- transfers between branches ----------
pages.transfers = async function (el) {
  const [products, list] = await Promise.all([api('/products'), api('/transfers')]);
  const others = state.branches.filter(b => b.id !== state.branch.id);
  const byId = new Map(products.map(p => [p.id, p]));
  let lines = [{ pid: products[0]?.id, qty: 1, serials: '' }];
  el.innerHTML = `<div class="panel"><h3>تحويل جديد من: ${esc(state.branch.name)}</h3><div class="body">
    ${others.length && products.length ? `<div class="row"><div class="field"><label>إلى فرع</label><select id="to">${partyOptions(others)}</select></div><div class="field"><label>ملاحظة</label><input id="note"></div></div>
    <div id="pl"></div><button class="btn sec sm" id="addl">+ صنف</button> <button class="btn" id="go">تنفيذ التحويل</button>`
      : '<p style="color:#64748b">أضف فرعاً آخر ومنتجات أولاً لإجراء تحويل (شاشة الفروع).</p>'}</div></div>
    <div class="panel"><h3>سجل التحويلات</h3><div class="tablewrap"><table><thead><tr><th>#</th><th>من</th><th>إلى</th><th>التاريخ</th><th>الأصناف</th><th>المستخدم</th></tr></thead><tbody>
    ${list.map(t => `<tr><td>${t.id}</td><td>${esc(t.from_name)}</td><td>${esc(t.to_name)}</td><td>${esc(t.created_at)}</td><td>${t.items.map(i => `${esc(i.name)} × ${num(i.qty)}`).join('، ')}</td><td>${esc(t.user || '')}</td></tr>`).join('')
      || '<tr><td class="empty" colspan="6">لا توجد تحويلات</td></tr>'}</tbody></table></div></div>`;
  if (!others.length || !products.length) return;
  const cnt = l => l.serials.split(/[\s,;]+/).filter(Boolean).length;
  const drawL = () => {
    $('#pl').innerHTML = lines.map((l, i) => {
      const p = byId.get(l.pid);
      return `<div class="cart-line"><select data-p="${i}" style="flex:2">${products.map(x => `<option value="${x.id}" ${x.id === l.pid ? 'selected' : ''}>${esc(x.name)} (المتوفر ${num(x.qty)})</option>`).join('')}</select>
        <input type="number" min="0.001" step="any" value="${p.track_serial ? cnt(l) : l.qty}" data-q="${i}" ${p.track_serial ? 'readonly' : ''}><button class="btn sm danger" data-r="${i}">×</button></div>
        ${p.track_serial ? `<textarea data-s="${i}" rows="2" placeholder="أرقام السيريال المراد تحويلها (واحد لكل سطر)">${esc(l.serials)}</textarea>` : ''}`;
    }).join('');
  };
  $('#pl').onchange = e => {
    const t = e.target.dataset;
    if (t.p != null) lines[t.p] = { pid: Number(e.target.value), qty: 1, serials: '' };
    if (t.q != null) lines[t.q].qty = Number(e.target.value) || 0;
    drawL();
  };
  $('#pl').oninput = e => { const i = e.target.dataset.s; if (i != null) { lines[i].serials = e.target.value; $('#pl').querySelector(`[data-q="${i}"]`).value = cnt(lines[i]); } };
  $('#pl').onclick = e => { const i = e.target.dataset.r; if (i != null && lines.length > 1) { lines.splice(i, 1); drawL(); } };
  $('#addl').onclick = () => { lines.push({ pid: products[0].id, qty: 1, serials: '' }); drawL(); };
  $('#go').onclick = guard(async () => {
    const items = lines.map(l => { const p = byId.get(l.pid); return p.track_serial ? { product_id: l.pid, qty: cnt(l), serials: l.serials.split(/[\s,;]+/).filter(Boolean) } : { product_id: l.pid, qty: l.qty }; });
    await api('/transfers', 'POST', { to_branch: Number($('#to').value), items, note: $('#note').value });
    toast('تم التحويل'); render();
  });
  drawL();
};

// ---------- reports ----------
pages.reports = async function (el) {
  el.innerHTML = `<div class="toolbar no-print"><div><label>من</label><input type="date" id="from" value="${monthStart()}"></div>
    <div><label>إلى</label><input type="date" id="to" value="${today()}"></div>${branchSel()}<button class="btn" id="go" style="align-self:end">عرض</button>
    <button class="btn sec" id="print" style="align-self:end">طباعة</button></div><div id="rep"></div>`;
  const load = guard(async () => {
    const r = await api(`/reports?from=${$('#from').value}&to=${$('#to').value}&${brParam()}`);
    const s = r.summary, max = Math.max(1, ...r.daily.map(d => d.total));
    const kpi = (cls, n, l) => `<div class="stat ${cls}"><div><div class="num">${n}</div><div class="lbl">${l}</div></div></div>`;
    $('#rep').innerHTML = `<div class="stats">${kpi('g-blue', num(s.invoices), 'عدد الفواتير')}${kpi('g-green', money(s.net_sales), 'صافي المبيعات (بعد المرتجعات)')}
      ${kpi('g-purple', money(s.profit), 'صافي الربح (بعد المصاريف)')}${kpi('g-orange', money(s.credit), 'مبيعات آجلة')}</div>
      <div class="grid2"><div class="panel"><h3>المبيعات اليومية</h3><div class="body">
      ${r.daily.map(d => `<div style="display:flex;align-items:center;gap:10px;margin:6px 0"><span style="width:90px;font-size:13px">${esc(d.day)}</span>
        <div style="flex:1;background:#eef2ff;border-radius:6px;height:20px"><div style="width:${d.total / max * 100}%;background:#3b82f6;height:100%;border-radius:6px"></div></div>
        <b style="min-width:90px;text-align:left;font-size:13px">${money(d.total)}</b></div>`).join('') || '<p style="color:#64748b">لا توجد بيانات</p>'}</div></div>
      <div class="panel"><h3>الأكثر مبيعاً</h3><div class="tablewrap"><table><thead><tr><th>المنتج</th><th>الكمية (وحدة أساسية)</th><th>الإجمالي</th></tr></thead><tbody>
      ${r.top.map(t => `<tr><td>${esc(t.name)}</td><td>${num(t.qty)}</td><td>${money(t.total)}</td></tr>`).join('') || '<tr><td class="empty" colspan="3">لا توجد بيانات</td></tr>'}</tbody></table></div></div></div>
      ${r.by_currency.length ? `<div class="panel"><h3>المقبوضات بالعملات الأخرى</h3><div class="tablewrap"><table><thead><tr><th>العملة</th><th>المبلغ المقبوض</th><th>ما يعادله (${esc(cur())})</th></tr></thead><tbody>
      ${r.by_currency.map(c => `<tr><td>${esc(c.code)}</td><td>${num(c.foreign)}</td><td>${money(c.base)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
      <div class="panel"><h3>ملخص إضافي</h3><div class="quick">
      <div><b>${money(s.discounts)}</b><span>إجمالي الخصومات</span></div><div><b>${money(s.returns)}</b><span>المرتجعات</span></div>
      <div><b>${money(s.expenses)}</b><span>المصاريف</span></div><div><b>${money(s.gross_profit)}</b><span>الربح قبل المصاريف</span></div>
      <div><b>${money(s.debt_collected)}</b><span>ديون تم تحصيلها (كل الفروع)</span></div><div><b>${money(s.payables)}</b><span>مستحق للموردين</span></div>
      <div><b>${money(r.stock.cost_value)}</b><span>قيمة المخزون (تكلفة)</span></div><div><b>${money(r.stock.sale_value)}</b><span>قيمة المخزون (بيع)</span></div></div></div>`;
  });
  $('#go').onclick = load; $('#print').onclick = () => { track('طباعة تقرير'); window.print(); };
  await load();
};
