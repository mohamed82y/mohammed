'use strict';
const L = require('../lib');
const { db, wrap, bad, tx, need, round2, r3, getStock, addStock, serialLog, currencyRate, branchScope } = L;

function resolveUnit(p, name) {
  if (!name || name === p.base_unit) return { factor: 1, uname: p.base_unit, uprice: p.price };
  const u = db.prepare('SELECT * FROM product_units WHERE product_id=? AND name=?').get(p.id, name);
  if (!u) throw bad(`وحدة غير معروفة: ${name}`);
  return { factor: u.factor, uname: u.name, uprice: u.price };
}
const getProduct = id => db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(id);

module.exports = (app, auth) => {
  // ---------- sales ----------
  app.post('/api/sales', auth, need('pos'), wrap((req, res) => {
    const b = req.body || {};
    if (b.client_uid) { // an offline sale that was already synced: answer idempotently
      const ex = db.prepare('SELECT id,subtotal,discount,total,paid FROM sales WHERE client_uid=?').get(String(b.client_uid));
      if (ex) return res.json({ ...ex, debt: round2(ex.total - ex.paid), duplicate: true });
    }
    if (!Array.isArray(b.items) || !b.items.length) throw bad('السلة فارغة');
    const offline = !!b.offline;
    const branch = req.branchId;
    const out = tx(() => {
      let subtotal = 0;
      const lines = [], needBase = new Map(), names = new Map(), usedSerials = new Set();
      for (const it of b.items) {
        const p = getProduct(it.product_id);
        if (!p) throw bad('منتج غير موجود');
        names.set(p.id, p.name);
        const qty = Number(it.qty);
        if (!(qty > 0)) throw bad('كمية غير صحيحة');
        const { factor, uname, uprice } = resolveUnit(p, it.unit);
        let price = uprice;
        if (it.price != null && it.price !== '') { price = Number(it.price); if (!(price >= 0)) throw bad('سعر غير صحيح'); }
        let serialIds = null;
        if (p.track_serial) {
          if (offline) throw bad(`المنتج ${p.name} يتطلب رقم سيريال ولا يُباع بدون اتصال`);
          if (!Number.isInteger(qty)) throw bad('كمية المنتج ذي السيريال يجب أن تكون عدداً صحيحاً');
          const list = Array.isArray(it.serials) ? it.serials.map(String) : [];
          if (list.length !== qty) throw bad(`اختر ${qty} رقم سيريال للمنتج ${p.name}`);
          serialIds = list.map(s => {
            if (usedSerials.has(`${p.id}|${s}`)) throw bad(`سيريال مكرر: ${s}`);
            usedSerials.add(`${p.id}|${s}`);
            const row = db.prepare("SELECT id FROM serials WHERE product_id=? AND serial=? AND status='in_stock' AND branch_id=?").get(p.id, s, branch);
            if (!row) throw bad(`السيريال غير متاح في هذا الفرع: ${s}`);
            return row.id;
          });
        }
        const base = r3(qty * factor);
        needBase.set(p.id, r3((needBase.get(p.id) || 0) + base));
        subtotal += price * qty;
        lines.push({ p, qty, factor, uname, price, serialIds, base });
      }
      if (!offline) for (const [pid, n] of needBase) {
        const have = getStock(pid, branch);
        if (have < n - 1e-9) throw bad(`الكمية غير كافية للمنتج: ${names.get(pid)} (المتوفر ${have})`);
      }
      subtotal = round2(subtotal);
      const disc = round2(Math.min(Math.max(Number(b.discount) || 0, 0), subtotal));
      const total = round2(subtotal - disc);
      let paidAmt, payCur = '', payRate = 1, payForeign = 0;
      if (b.pay_currency) {
        payCur = String(b.pay_currency); payRate = currencyRate(payCur); payForeign = Number(b.pay_amount);
        if (!(payForeign >= 0)) throw bad('مبلغ الدفع غير صحيح');
        paidAmt = round2(Math.min(total, payForeign * payRate));
        if (total - paidAmt <= 0.05) paidAmt = total; // the foreign amount shown at the till is rounded to 2 decimals
      } else {
        paidAmt = b.paid == null || b.paid === '' ? total : round2(Math.min(Math.max(Number(b.paid), 0), total));
      }
      const customerId = b.customer_id ? Number(b.customer_id) : null;
      if (customerId && !db.prepare('SELECT 1 FROM customers WHERE id=?').get(customerId)) throw bad('عميل غير موجود');
      if (paidAmt < total - 0.001 && !customerId) throw bad('البيع بالدين يتطلب اختيار عميل');
      let created = null;
      if (offline && typeof b.created_at === 'string' && /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d)?/.test(b.created_at))
        created = b.created_at.replace('T', ' ').slice(0, 19);
      const r = db.prepare(
        `INSERT INTO sales(customer_id,user_id,subtotal,discount,total,paid,branch_id,client_uid,pay_currency,pay_rate,pay_foreign,offline,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(?,datetime('now','localtime')))`
      ).run(customerId, req.user.id, subtotal, disc, total, paidAmt, branch, b.client_uid ? String(b.client_uid) : null, payCur, payRate, payForeign, offline ? 1 : 0, created);
      const sid = Number(r.lastInsertRowid);
      for (const l of lines) {
        const ir = db.prepare('INSERT INTO sale_items(sale_id,product_id,name,qty,price,cost,unit,factor) VALUES(?,?,?,?,?,?,?,?)')
          .run(sid, l.p.id, l.p.name, l.qty, l.price, l.p.cost * l.factor, l.uname, l.factor);
        const itemId = Number(ir.lastInsertRowid);
        addStock(l.p.id, branch, -l.base);
        for (const sidn of l.serialIds || []) {
          db.prepare("UPDATE serials SET status='sold',sale_id=?,sale_item_id=?,sold_at=datetime('now','localtime') WHERE id=?").run(sid, itemId, sidn);
          serialLog(sidn, 'sold', sid, branch);
        }
      }
      return { id: sid, subtotal, discount: disc, total, paid: paidAmt, debt: round2(total - paidAmt) };
    });
    res.json(out);
  }));

  app.get('/api/sales', auth, need('invoices'), wrap((req, res) => {
    const { from, to } = req.query;
    const br = branchScope(req);
    res.json(db.prepare(
      `SELECT s.*,COALESCE(c.name,'زبون نقدي') customer,u.name cashier,b.name branch FROM sales s
       LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.user_id LEFT JOIN branches b ON b.id=s.branch_id
       WHERE (?=0 OR s.branch_id=?) AND (? IS NULL OR date(s.created_at)>=date(?)) AND (? IS NULL OR date(s.created_at)<=date(?))
       ORDER BY s.id DESC LIMIT 500`
    ).all(br, br, from || null, from || null, to || null, to || null));
  }));
  app.get('/api/sales/:id', auth, need('invoices', 'pos'), wrap((req, res) => {
    const sale = db.prepare(
      `SELECT s.*,COALESCE(c.name,'زبون نقدي') customer,c.phone customer_phone FROM sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE s.id=?`
    ).get(req.params.id);
    if (!sale) throw Object.assign(new Error('غير موجود'), { status: 404 });
    sale.items = db.prepare('SELECT * FROM sale_items WHERE sale_id=?').all(req.params.id);
    for (const i of sale.items) i.serials = db.prepare('SELECT serial FROM serials WHERE sale_item_id=?').all(i.id).map(r => r.serial);
    res.json(sale);
  }));

  // ---------- returns ----------
  function saleReturnState(saleId) {
    const sale = db.prepare('SELECT * FROM sales WHERE id=?').get(saleId);
    if (!sale) return null;
    const items = db.prepare(
      `SELECT i.*,COALESCE((SELECT SUM(qty) FROM return_items WHERE sale_item_id=i.id),0) returned FROM sale_items i WHERE i.sale_id=?`).all(saleId);
    for (const i of items) {
      i.returnable = r3(i.qty - i.returned);
      i.sold_serials = db.prepare("SELECT serial FROM serials WHERE sale_item_id=? AND status='sold'").all(i.id).map(r => r.serial);
    }
    const reduced = db.prepare('SELECT COALESCE(SUM(debt_reduction),0) v FROM returns WHERE sale_id=?').get(saleId).v;
    return { sale, items, reduced };
  }
  app.get('/api/sales/:id/returnable', auth, need('returns'), wrap((req, res) => {
    const st = saleReturnState(req.params.id);
    if (!st) throw Object.assign(new Error('غير موجود'), { status: 404 });
    res.json(st);
  }));
  app.post('/api/returns', auth, need('returns'), wrap((req, res) => {
    const { sale_id, items } = req.body || {};
    if (!Array.isArray(items) || !items.length) throw bad('اختر أصنافاً للإرجاع');
    const out = tx(() => {
      const st = saleReturnState(sale_id);
      if (!st) throw bad('الفاتورة غير موجودة');
      const { sale } = st;
      const ratio = sale.subtotal > 0 ? sale.total / sale.subtotal : 1; // spread the invoice discount proportionally
      let total = 0;
      const lines = [];
      for (const it of items) {
        const qty = Number(it.qty);
        if (!(qty > 0)) continue;
        const line = st.items.find(x => x.id === Number(it.sale_item_id));
        if (!line) throw bad('صنف غير موجود في الفاتورة');
        if (qty > line.returnable + 1e-9) throw bad(`الكمية أكبر من المتاح للإرجاع: ${line.name} (${line.returnable})`);
        let serialRows = [];
        if (line.sold_serials.length || db.prepare('SELECT track_serial FROM products WHERE id=?').get(line.product_id)?.track_serial) {
          const list = Array.isArray(it.serials) ? it.serials.map(String) : [];
          if (list.length !== qty) throw bad(`اختر ${qty} رقم سيريال لإرجاعه من ${line.name}`);
          serialRows = list.map(s => {
            if (!line.sold_serials.includes(s)) throw bad(`السيريال ${s} لم يُبَع في هذه الفاتورة أو أُرجع سابقاً`);
            return db.prepare('SELECT id FROM serials WHERE product_id=? AND serial=?').get(line.product_id, s).id;
          });
        }
        const refund = round2(line.price * qty * ratio);
        total += refund;
        lines.push({ line, qty, refund, serialRows });
      }
      if (!lines.length) throw bad('اختر كميات للإرجاع');
      total = round2(total);
      const outstanding = Math.max(0, round2(sale.total - sale.paid - st.reduced));
      const debtRed = sale.customer_id ? round2(Math.min(total, outstanding)) : 0;
      const cash = round2(total - debtRed);
      const r = db.prepare('INSERT INTO returns(sale_id,user_id,total,debt_reduction,cash_refund,branch_id) VALUES(?,?,?,?,?,?)')
        .run(sale.id, req.user.id, total, debtRed, cash, sale.branch_id);
      const rid = Number(r.lastInsertRowid);
      for (const l of lines) {
        db.prepare('INSERT INTO return_items(return_id,sale_item_id,product_id,name,qty,refund,cost) VALUES(?,?,?,?,?,?,?)')
          .run(rid, l.line.id, l.line.product_id, l.line.name, l.qty, l.refund, l.line.cost);
        if (l.line.product_id) addStock(l.line.product_id, sale.branch_id, l.qty * l.line.factor);
        for (const sidn of l.serialRows) {
          db.prepare("UPDATE serials SET status='in_stock',sale_id=NULL,sale_item_id=NULL,sold_at=NULL,branch_id=? WHERE id=?").run(sale.branch_id, sidn);
          serialLog(sidn, 'returned', rid, sale.branch_id, `مرتجع من فاتورة #${sale.id}`);
        }
      }
      return { id: rid, total, debt_reduction: debtRed, cash_refund: cash };
    });
    res.json(out);
  }));
  app.get('/api/returns', auth, need('returns', 'invoices'), wrap((req, res) => {
    const br = branchScope(req);
    res.json(db.prepare(
      `SELECT r.*,COALESCE(c.name,'زبون نقدي') customer FROM returns r JOIN sales s ON s.id=r.sale_id
       LEFT JOIN customers c ON c.id=s.customer_id WHERE (?=0 OR r.branch_id=?) ORDER BY r.id DESC LIMIT 300`).all(br, br));
  }));

  // ---------- purchases ----------
  app.post('/api/purchases', auth, need('purchases'), wrap((req, res) => {
    const { supplier_id, items, paid } = req.body || {};
    if (!Array.isArray(items) || !items.length) throw bad('أضف أصنافاً للفاتورة');
    const branch = req.branchId;
    const out = tx(() => {
      if (!db.prepare('SELECT 1 FROM suppliers WHERE id=?').get(supplier_id)) throw bad('اختر المورد');
      let total = 0;
      const lines = items.map(it => {
        const p = getProduct(it.product_id);
        if (!p) throw bad('منتج غير موجود');
        const qty = Number(it.qty), cost = Number(it.cost);
        if (!(qty > 0) || !(cost >= 0)) throw bad('كمية أو تكلفة غير صحيحة');
        const { factor, uname } = resolveUnit(p, it.unit);
        let serials = null;
        if (p.track_serial) {
          if (!Number.isInteger(qty)) throw bad('كمية المنتج ذي السيريال يجب أن تكون عدداً صحيحاً');
          serials = [...new Set((Array.isArray(it.serials) ? it.serials : []).map(s => String(s).trim()).filter(Boolean))];
          if (serials.length !== qty) throw bad(`أدخل ${qty} رقم سيريال مختلف للمنتج ${p.name}`);
          for (const s of serials) if (db.prepare('SELECT 1 FROM serials WHERE product_id=? AND serial=?').get(p.id, s)) throw bad(`السيريال موجود مسبقاً: ${s}`);
        }
        total += qty * cost;
        return { p, qty, cost, factor, uname, serials };
      });
      total = round2(total);
      const paidAmt = paid == null || paid === '' ? total : round2(Math.min(Math.max(Number(paid), 0), total));
      const r = db.prepare('INSERT INTO purchases(supplier_id,user_id,total,paid,branch_id) VALUES(?,?,?,?,?)').run(supplier_id, req.user.id, total, paidAmt, branch);
      const pid = Number(r.lastInsertRowid);
      for (const l of lines) {
        db.prepare('INSERT INTO purchase_items(purchase_id,product_id,name,qty,cost,unit,factor) VALUES(?,?,?,?,?,?,?)').run(pid, l.p.id, l.p.name, l.qty, l.cost, l.uname, l.factor);
        addStock(l.p.id, branch, l.qty * l.factor);
        db.prepare('UPDATE products SET cost=? WHERE id=?').run(Math.round((l.cost / l.factor) * 10000) / 10000, l.p.id);
        for (const s of l.serials || []) {
          const sr = db.prepare('INSERT INTO serials(product_id,serial,branch_id,purchase_id) VALUES(?,?,?,?)').run(l.p.id, s, branch, pid);
          serialLog(Number(sr.lastInsertRowid), 'received', pid, branch, `فاتورة شراء #${pid}`);
        }
      }
      return { id: pid, total, paid: paidAmt, balance: round2(total - paidAmt) };
    });
    res.json(out);
  }));
  app.get('/api/purchases', auth, need('purchases'), wrap((req, res) => {
    const br = branchScope(req);
    res.json(db.prepare(
      `SELECT p.*,s.name supplier,b.name branch FROM purchases p JOIN suppliers s ON s.id=p.supplier_id LEFT JOIN branches b ON b.id=p.branch_id
       WHERE (?=0 OR p.branch_id=?) ORDER BY p.id DESC LIMIT 300`).all(br, br));
  }));
  app.get('/api/purchases/:id', auth, need('purchases'), wrap((req, res) => {
    const p = db.prepare('SELECT p.*,s.name supplier FROM purchases p JOIN suppliers s ON s.id=p.supplier_id WHERE p.id=?').get(req.params.id);
    if (!p) throw Object.assign(new Error('غير موجود'), { status: 404 });
    p.items = db.prepare('SELECT * FROM purchase_items WHERE purchase_id=?').all(req.params.id);
    p.serials = db.prepare('SELECT s.serial,pr.name FROM serials s JOIN products pr ON pr.id=s.product_id WHERE s.purchase_id=?').all(req.params.id);
    res.json(p);
  }));

  // ---------- stock transfers between branches ----------
  app.post('/api/transfers', auth, need('transfers'), wrap((req, res) => {
    const { to_branch, items, note = '' } = req.body || {};
    const from = req.branchId, to = Number(to_branch);
    if (!to || to === from) throw bad('اختر فرعاً مختلفاً للتحويل إليه');
    if (!db.prepare('SELECT 1 FROM branches WHERE id=? AND active=1').get(to)) throw bad('فرع غير صحيح');
    if (!Array.isArray(items) || !items.length) throw bad('أضف أصنافاً للتحويل');
    const out = tx(() => {
      const r = db.prepare('INSERT INTO stock_transfers(from_branch,to_branch,user_id,note) VALUES(?,?,?,?)').run(from, to, req.user.id, String(note));
      const tid = Number(r.lastInsertRowid);
      const totals = new Map();
      for (const it of items) {
        const p = getProduct(it.product_id);
        const qty = Number(it.qty);
        if (!p || !(qty > 0)) throw bad('بيانات صنف غير صحيحة');
        totals.set(p.id, r3((totals.get(p.id) || 0) + qty));
        if (getStock(p.id, from) < totals.get(p.id) - 1e-9) throw bad(`الكمية غير كافية للمنتج: ${p.name} (المتوفر ${getStock(p.id, from)})`);
        if (p.track_serial) {
          const list = Array.isArray(it.serials) ? it.serials.map(String) : [];
          if (!Number.isInteger(qty) || list.length !== qty) throw bad(`اختر ${qty} رقم سيريال للمنتج ${p.name}`);
          for (const s of list) {
            const row = db.prepare("SELECT id FROM serials WHERE product_id=? AND serial=? AND status='in_stock' AND branch_id=?").get(p.id, s, from);
            if (!row) throw bad(`السيريال غير متاح في هذا الفرع: ${s}`);
            db.prepare('UPDATE serials SET branch_id=? WHERE id=?').run(to, row.id);
            serialLog(row.id, 'transferred', tid, to, `من فرع ${from} إلى فرع ${to}`);
          }
        }
        db.prepare('INSERT INTO transfer_items(transfer_id,product_id,name,qty) VALUES(?,?,?,?)').run(tid, p.id, p.name, qty);
        addStock(p.id, from, -qty);
        addStock(p.id, to, qty);
      }
      return { id: tid };
    });
    res.json(out);
  }));
  app.get('/api/transfers', auth, need('transfers'), wrap((req, res) => {
    const rows = db.prepare(
      `SELECT t.*,f.name from_name,b.name to_name,u.name user FROM stock_transfers t JOIN branches f ON f.id=t.from_branch
       JOIN branches b ON b.id=t.to_branch LEFT JOIN users u ON u.id=t.user_id ORDER BY t.id DESC LIMIT 200`).all();
    for (const t of rows) t.items = db.prepare('SELECT name,qty FROM transfer_items WHERE transfer_id=?').all(t.id);
    res.json(rows);
  }));
};
