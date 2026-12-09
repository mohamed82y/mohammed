'use strict';
// ---------- point of sale ----------
const PosState = { cart: [] }; // survives re-renders (e.g. switching screens) within the session

function parseScaleBarcode(code, products) {
  const pre = String(state.settings.scale_prefix || '20');
  if (!/^\d{13}$/.test(code) || !code.startsWith(pre)) return null;
  const plu = code.slice(pre.length, 7), value = Number(code.slice(7, 12));
  const p = products.find(x => x.plu && (/^\d+$/.test(x.plu) ? Number(x.plu) === Number(plu) : x.plu === plu));
  if (!p) return null;
  const qty = state.settings.scale_mode === 'price' ? Math.round((value / 100 / p.price) * 1000) / 1000 : value / 1000;
  return qty > 0 ? { p, qty } : null;
}

function receiptHtml(s) {
  const lines = s.items.map(i => `<tr><td>${esc(i.name)}${i.serials && i.serials.length ? `<br><small>${esc(i.serials.join('، '))}</small>` : ''}</td>
    <td>${num(i.qty)} ${esc(i.unit || '')}</td><td>${money(i.price)}</td><td>${money(i.price * i.qty)}</td></tr>`).join('');
  const debt = Math.round((s.total - s.paid) * 100) / 100;
  return `<p style="text-align:center"><b>${esc(state.settings.store_name)}</b><br>${s.id ? 'فاتورة #' + s.id + '<br>' : '<span style="color:#b45309">بانتظار المزامنة مع الخادم</span><br>'}${esc(s.created_at || '')}<br>العميل: ${esc(s.customer || 'زبون نقدي')}</p>
    <table><thead><tr><th>المنتج</th><th>الكمية</th><th>السعر</th><th>المجموع</th></tr></thead><tbody>${lines}</tbody></table>
    <div class="totals"><div><span>المجموع</span><b>${money(s.subtotal)}</b></div><div><span>الخصم</span><b>${money(s.discount)}</b></div>
    <div class="grand"><span>الإجمالي</span><b>${money(s.total)}</b></div><div><span>المدفوع</span><b>${money(s.paid)}</b></div>
    ${s.pay_currency ? `<div><span>المقبوض بعملة ${esc(s.pay_currency)}</span><b>${num(s.pay_foreign)}</b></div>` : ''}
    ${debt > 0.001 ? `<div style="color:#dc2626"><span>المتبقي (دين)</span><b>${money(debt)}</b></div>` : ''}</div>
    <p style="text-align:center;color:#64748b">${esc(state.settings.receipt_footer)}</p>`;
}
function receiptText(s) {
  const debt = Math.round((s.total - s.paid) * 100) / 100;
  return [`*${state.settings.store_name}*`, s.id ? `فاتورة رقم ${s.id}` : 'فاتورة', s.created_at || '', '',
    ...s.items.map(i => `• ${i.name} × ${num(i.qty)} ${i.unit || ''} = ${money(i.price * i.qty)}`), '',
    `الإجمالي: ${money(s.total)}`, `المدفوع: ${money(s.paid)}`, debt > 0.001 ? `المتبقي: ${money(debt)}` : '', '', state.settings.receipt_footer || ''].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}
function showReceipt(s) {
  const bg = modal(s.id ? 'فاتورة #' + s.id : 'فاتورة (محفوظة على الجهاز)', `<div id="receipt">${receiptHtml(s)}</div>
    <div class="field no-print" style="margin-top:12px"><label>رقم واتساب للعميل</label><input id="waphone" value="${esc(s.customer_phone || '')}" placeholder="مثال 0599123456"></div>
    <div style="display:flex;gap:8px"><button type="button" class="btn sec" id="pr">طباعة</button><button type="button" class="btn ok" id="wa">إرسال عبر واتساب</button></div>`, null, '', { noFocus: true });
  $('#pr', bg).onclick = () => { printHtml($('#receipt', bg).innerHTML, 'فاتورة'); track('طباعة فاتورة', String(s.id || 'محلية')); };
  $('#wa', bg).onclick = () => waSend($('#waphone', bg).value, receiptText(s), 'فاتورة ' + (s.id || ''));
}
async function showReceiptById(id) { showReceipt(await api('/sales/' + id)); }

pages.pos = async function (el) {
  let products, customers, currencies, offlineMode = false;
  try {
    [products, customers, currencies] = await Promise.all([api('/products'), api('/customers'), api('/currencies')]);
    lsSet('pos_cache', { products, customers, currencies, time: nowLocal() });
  } catch (e) {
    if (!e.offline) throw e;
    const c = lsGet('pos_cache', null);
    if (!c) throw new Error('لا يوجد اتصال ولا توجد بيانات محفوظة. افتح نقطة البيع مرة واحدة أثناء الاتصال أولاً.');
    ({ products, customers, currencies } = c); offlineMode = true;
    toast('وضع عدم الاتصال: تعمل البيانات المحفوظة آخر مرة', true);
  }
  const cart = PosState.cart;
  const byId = new Map(products.map(p => [p.id, p]));
  // drop lines whose product disappeared or whose stock changed under us
  for (let i = cart.length - 1; i >= 0; i--) if (!byId.has(cart[i].pid)) cart.splice(i, 1);

  el.innerHTML = `<div class="pos">
    <div><div class="toolbar"><input class="grow" id="q" placeholder="ابحث بالاسم أو امسح الباركود ثم Enter" autofocus></div><div class="pgrid" id="grid"></div></div>
    <div class="panel"><h3>السلة</h3><div class="body">
      <div id="cart"></div>
      <div class="field" style="margin-top:12px"><label>العميل</label>
        <select id="cust"><option value="">زبون نقدي</option>${customers.map(c => `<option value="${c.id}">${esc(c.name)}${c.debt > 0 ? ' (دين ' + money(c.debt) + ')' : ''}</option>`).join('')}</select></div>
      <div class="row"><div class="field"><label>خصم (${esc(cur())})</label><input id="disc" type="number" min="0" step="0.01" value="0"></div>
      <div class="field"><label>عملة الدفع</label><select id="paycur"><option value="">${esc(cur())}</option>${currencies.map(c => `<option value="${esc(c.code)}">${esc(c.code)} — ${esc(c.name)}</option>`).join('')}</select></div></div>
      <div class="field"><label id="paidlbl">المدفوع (اتركه فارغاً للدفع الكامل)</label><input id="paid" type="number" min="0" step="0.01"></div>
      <div class="totals" id="tot"></div>
      <button class="btn ok" id="pay" style="width:100%;margin-top:10px;padding:12px">إتمام البيع</button>
    </div></div></div>`;

  const usedBase = (pid, except) => cart.reduce((a, l) => a + (l.pid === pid && l !== except ? l.qty * l.factor : 0), 0);
  const unitsOf = p => [{ name: p.base_unit, factor: 1, price: p.price }, ...p.units];
  const drawGrid = () => {
    const q = $('#q').value.trim().toLowerCase();
    const f = products.filter(p => !q || p.name.toLowerCase().includes(q) || (p.barcode || '').toLowerCase() === q || (p.category || '').toLowerCase().includes(q));
    $('#grid').innerHTML = f.length ? f.map(p => `<div class="pcard ${p.qty <= 0 ? 'out' : ''}" data-id="${p.id}"><b>${esc(p.name)}</b><span class="pr">${money(p.price)}</span>
      <small>المتوفر: ${num(p.qty)} ${esc(p.base_unit)}${p.track_serial ? ' · سيريال' : ''}${p.units.length ? ' · ' + p.units.length + ' وحدات' : ''}</small></div>`).join('')
      : '<p style="color:#64748b">لا توجد نتائج</p>';
  };
  const calc = () => {
    const sub = cart.reduce((a, l) => a + l.price * l.qty, 0);
    const disc = Math.min(Math.max(Number($('#disc').value) || 0, 0), sub);
    const total = Math.round((sub - disc) * 100) / 100;
    const code = $('#paycur').value, rate = code ? currencies.find(c => c.code === code).rate : 1;
    const raw = $('#paid').value;
    let paid, payForeign = null;
    if (code) {
      const full = Math.ceil((total / rate) * 100) / 100;
      payForeign = raw === '' ? full : Math.max(Number(raw) || 0, 0);
      paid = Math.min(total, payForeign * rate); if (total - paid <= 0.05) paid = total;
      $('#paidlbl').textContent = `المبلغ المقبوض بعملة ${code} (الكامل ≈ ${full.toFixed(2)})`;
    } else {
      paid = raw === '' ? total : Math.min(Math.max(Number(raw) || 0, 0), total);
      $('#paidlbl').textContent = 'المدفوع (اتركه فارغاً للدفع الكامل)';
    }
    paid = Math.round(paid * 100) / 100;
    const debt = Math.round((total - paid) * 100) / 100;
    $('#tot').innerHTML = `<div><span>المجموع</span><b>${money(sub)}</b></div><div><span>الخصم</span><b>${money(disc)}</b></div>
      <div class="grand"><span>الإجمالي</span><b>${money(total)}</b></div>
      ${currencies.length && total > 0 ? `<div class="conv">${currencies.map(c => `${(total / c.rate).toFixed(2)} ${esc(c.symbol || c.code)}`).join(' &nbsp;|&nbsp; ')}</div>` : ''}
      ${debt > 0.001 ? `<div style="color:#dc2626"><span>دين</span><b>${money(debt)}</b></div>` : ''}`;
    return { sub, disc, total, paid, debt, code, payForeign };
  };
  const drawCart = () => {
    $('#cart').innerHTML = cart.length ? cart.map((l, i) => {
      const p = byId.get(l.pid);
      return `<div class="cart-line"><div class="nm"><b>${esc(l.name)}</b><br>
        ${p.units.length ? `<select data-u="${i}" class="unitsel">${unitsOf(p).map(u => `<option value="${esc(u.name)}" ${u.name === l.unit ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>` : `<small>${esc(l.unit)}</small>`}
        <small> ${money(l.price)}</small>${l.track ? `<br><button type="button" class="btn sm sec" data-ser="${i}">سيريال (${l.serials.length})</button>` : ''}</div>
        <input type="number" min="0.001" step="any" value="${l.qty}" data-q="${i}" ${l.track ? 'readonly' : ''}><b style="min-width:70px;text-align:left">${money(l.price * l.qty)}</b>
        <button class="btn sm danger" data-r="${i}">×</button></div>`;
    }).join('') : '<p style="color:#64748b;text-align:center">السلة فارغة</p>';
    calc();
  };
  const addProduct = (p, unitName, qty = 1) => {
    if (p.track_serial && (offlineMode || state.offline)) return toast('المنتجات ذات السيريال لا تُباع بدون اتصال', true);
    const u = unitsOf(p).find(x => x.name === (unitName || p.base_unit)) || unitsOf(p)[0];
    if (usedBase(p.id) + qty * u.factor > p.qty + 1e-9) return toast(`الكمية غير كافية (المتوفر ${num(p.qty)} ${p.base_unit})`, true);
    let l = p.track_serial ? null : cart.find(x => x.pid === p.id && x.unit === u.name);
    if (l) l.qty = Math.round((l.qty + qty) * 1000) / 1000;
    else {
      l = { pid: p.id, name: p.name, unit: u.name, factor: u.factor, price: u.price, qty: p.track_serial ? 0 : qty, track: !!p.track_serial, serials: [] };
      cart.push(l);
    }
    drawCart();
    if (p.track_serial) pickSerials(cart.indexOf(l));
  };
  async function pickSerials(i) {
    const l = cart[i], p = byId.get(l.pid);
    let list;
    try { list = await api(`/products/${l.pid}/serials`); } catch (e) { toast(e.message, true); return; }
    const taken = new Set(cart.filter(x => x !== l && x.pid === l.pid).flatMap(x => x.serials));
    list = list.filter(s => !taken.has(s.serial));
    const bg = modal('اختيار السيريال: ' + p.name, `<input id="serq" placeholder="ابحث أو امسح السيريال ثم Enter" style="margin-bottom:8px">
      <div class="serlist">${list.map(s => `<label class="serrow"><input type="checkbox" name="ser" value="${esc(s.serial)}" ${l.serials.includes(s.serial) ? 'checked' : ''}> ${esc(s.serial)}</label>`).join('') || '<p>لا توجد أرقام متوفرة في هذا الفرع</p>'}</div>
      <p id="sercount" style="color:#64748b"></p>`, async (d, b) => {
      l.serials = [...b.querySelectorAll('input[name=ser]:checked')].map(x => x.value);
      l.qty = l.serials.length;
      if (!l.qty) cart.splice(cart.indexOf(l), 1);
      drawCart();
    }, 'تأكيد');
    const upd = () => { $('#sercount', bg).textContent = `المحدد: ${bg.querySelectorAll('input[name=ser]:checked').length}`; };
    bg.addEventListener('change', upd); upd();
    const sq = $('#serq', bg);
    sq.oninput = () => { const v = sq.value.trim().toLowerCase(); bg.querySelectorAll('.serrow').forEach(r => r.style.display = !v || r.textContent.toLowerCase().includes(v) ? '' : 'none'); };
    sq.onkeydown = e => {
      if (e.key !== 'Enter') return; e.preventDefault();
      const hit = [...bg.querySelectorAll('input[name=ser]')].find(x => x.value.toLowerCase() === sq.value.trim().toLowerCase());
      if (hit) { hit.checked = true; sq.value = ''; sq.oninput(); upd(); } else toast('السيريال غير متوفر في هذا الفرع', true);
    };
  }

  $('#grid').onclick = e => { const c = e.target.closest('.pcard'); if (c) addProduct(byId.get(Number(c.dataset.id))); };
  $('#q').oninput = drawGrid;
  $('#q').onkeydown = e => {
    if (e.key !== 'Enter') return;
    const v = $('#q').value.trim(); if (!v) return;
    const sc = parseScaleBarcode(v, products);
    if (sc) addProduct(sc.p, sc.p.base_unit, sc.qty);
    else {
      let hit = null;
      for (const p of products) {
        if (p.barcode && p.barcode === v) { hit = [p, p.base_unit]; break; }
        const u = p.units.find(x => x.barcode && x.barcode === v); if (u) { hit = [p, u.name]; break; }
      }
      if (!hit) return toast('لا يوجد منتج بهذا الباركود', true);
      addProduct(hit[0], hit[1]);
    }
    $('#q').value = ''; drawGrid();
  };
  $('#cart').onchange = e => {
    const t = e.target.dataset;
    if (t.u != null) {
      const l = cart[t.u], p = byId.get(l.pid), u = unitsOf(p).find(x => x.name === e.target.value);
      if (usedBase(p.id, l) + l.qty * u.factor > p.qty + 1e-9) { toast('الكمية غير كافية بهذه الوحدة', true); return drawCart(); }
      l.unit = u.name; l.factor = u.factor; l.price = u.price; drawCart();
    }
    if (t.q != null) {
      const l = cart[t.q], p = byId.get(l.pid), v = Number(e.target.value);
      if (!(v > 0)) return drawCart();
      if (usedBase(p.id, l) + v * l.factor > p.qty + 1e-9) { toast('الكمية غير كافية', true); return drawCart(); }
      l.qty = v; drawCart();
    }
  };
  $('#cart').onclick = e => {
    const t = e.target.dataset;
    if (t.r != null) { cart.splice(t.r, 1); drawCart(); }
    if (t.ser != null) pickSerials(Number(t.ser));
  };
  for (const id of ['#disc', '#paid']) $(id).oninput = calc;
  $('#paycur').onchange = () => { $('#paid').value = ''; calc(); };

  $('#pay').onclick = guard(async () => {
    if (!cart.length) throw new Error('السلة فارغة');
    const t = calc(), custId = $('#cust').value || null;
    if (t.debt > 0.001 && !custId) throw new Error('البيع بالدين يتطلب اختيار عميل');
    for (const l of cart) if (l.track && l.serials.length !== l.qty) throw new Error(`اختر السيريال للمنتج ${l.name}`);
    const payload = {
      client_uid: uid(), customer_id: custId, discount: t.disc,
      items: cart.map(l => ({ product_id: l.pid, qty: l.qty, unit: l.unit, price: l.price, ...(l.track ? { serials: l.serials } : {}) })),
      ...(t.code ? { pay_currency: t.code, pay_amount: t.payForeign } : { paid: t.paid }),
    };
    const custName = custId ? customers.find(c => c.id === Number(custId))?.name : 'زبون نقدي';
    const custPhone = custId ? customers.find(c => c.id === Number(custId))?.phone : '';
    const preview = {
      id: null, created_at: nowLocal(), customer: custName, customer_phone: custPhone, subtotal: t.sub, discount: t.disc, total: t.total, paid: t.paid,
      pay_currency: t.code, pay_foreign: t.payForeign || 0, items: cart.map(l => ({ name: l.name, qty: l.qty, unit: l.unit, price: l.price })),
    };
    const queueIt = () => {
      if (cart.some(l => l.track)) throw new Error('لا يمكن إتمام بيع منتج ذي سيريال بدون اتصال');
      setQueue([...getQueue(), { payload: { ...payload, offline: true, created_at: nowLocal() }, preview }]);
      for (const l of cart) { const p = byId.get(l.pid); p.qty = Math.round((p.qty - l.qty * l.factor) * 1000) / 1000; }
      lsSet('pos_cache', { products, customers, currencies, time: nowLocal() });
      cart.length = 0; updateBanner(); toast('تم حفظ الفاتورة على الجهاز وستُرسل عند عودة الاتصال');
      showReceipt(preview); drawGrid(); drawCart();
    };
    if (offlineMode || state.offline) return queueIt();
    let r;
    try { r = await api('/sales', 'POST', payload); }
    catch (e) { if (e.offline) return queueIt(); throw e; }
    cart.length = 0; $('#paid').value = ''; $('#disc').value = '0';
    toast('تم البيع بنجاح');
    showReceiptById(r.id);
    pages.pos(el); // refresh stock & balances
  });
  drawGrid(); drawCart();
};
