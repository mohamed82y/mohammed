'use strict';
const L = require('../lib');
const { db, wrap, bad, tx, need, round2, r3, getStock, setStock, addStock, serialLog, customerDebts, supplierBalances } = L;

const PCOLS = 'p.id,p.name,p.category,p.barcode,p.plu,p.price,p.cost,p.min_qty,p.expiry_date,p.track_serial,p.base_unit';

function attachUnits(rows) {
  const units = db.prepare('SELECT product_id,name,factor,price,barcode FROM product_units ORDER BY factor').all();
  const by = new Map();
  for (const u of units) { if (!by.has(u.product_id)) by.set(u.product_id, []); by.get(u.product_id).push(u); }
  for (const r of rows) r.units = by.get(r.id) || [];
  return rows;
}
const productWithStock = (id, branch) => attachUnits(db.prepare(
  `SELECT ${PCOLS},COALESCE(s.qty,0) qty FROM products p LEFT JOIN stock s ON s.product_id=p.id AND s.branch_id=? WHERE p.id=?`).all(branch, id))[0];

function cleanBody(b, id) {
  const name = String(b.name || '').trim();
  if (!name) throw bad('اسم المنتج مطلوب');
  const num = (v, d = 0) => { const n = Number(v ?? d); if (!isFinite(n) || n < 0) throw bad('قيمة رقمية غير صحيحة'); return n; };
  const track = b.track_serial ? 1 : 0;
  const barcode = String(b.barcode || '').trim();
  const plu = String(b.plu || '').trim();
  const base_unit = String(b.base_unit || 'قطعة').trim() || 'قطعة';
  const units = track ? [] : (Array.isArray(b.units) ? b.units : []).map(u => ({
    name: String(u.name || '').trim(), factor: Number(u.factor), price: Number(u.price), barcode: String(u.barcode || '').trim(),
  })).filter(u => u.name || u.factor);
  const seen = new Set([base_unit]);
  for (const u of units) {
    if (!u.name || !(u.factor > 0) || !(u.price >= 0)) throw bad('بيانات وحدة القياس غير صحيحة (الاسم والمعامل والسعر)');
    if (seen.has(u.name)) throw bad(`اسم الوحدة مكرر: ${u.name}`);
    seen.add(u.name);
  }
  const codes = [barcode, ...units.map(u => u.barcode)].filter(Boolean);
  if (new Set(codes).size !== codes.length) throw bad('باركود مكرر داخل نفس المنتج');
  for (const c of codes) {
    const hit = db.prepare(
      `SELECT p.name FROM products p WHERE p.active=1 AND p.id<>? AND p.barcode=?
       UNION SELECT p.name FROM product_units u JOIN products p ON p.id=u.product_id WHERE p.active=1 AND p.id<>? AND u.barcode=?`).get(id || 0, c, id || 0, c);
    if (hit) throw bad(`الباركود ${c} مستخدم للمنتج: ${hit.name}`);
  }
  if (plu) {
    const hit = db.prepare('SELECT name FROM products WHERE active=1 AND id<>? AND plu=?').get(id || 0, plu);
    if (hit) throw bad(`رمز الميزان ${plu} مستخدم للمنتج: ${hit.name}`);
  }
  return {
    name, category: String(b.category || ''), barcode, plu, price: num(b.price), cost: num(b.cost),
    min_qty: num(b.min_qty, 5), expiry: b.expiry_date || null, track, base_unit, units,
    qty: b.qty === undefined || b.qty === '' ? null : num(b.qty),
  };
}
function writeUnits(pid, units) {
  db.prepare('DELETE FROM product_units WHERE product_id=?').run(pid);
  for (const u of units) db.prepare('INSERT INTO product_units(product_id,name,factor,price,barcode) VALUES(?,?,?,?,?)').run(pid, u.name, u.factor, u.price, u.barcode);
}

module.exports = (app, auth) => {
  const adminOnly = need('*');

  // ---------- products ----------
  app.get('/api/products', auth, need('products.view', 'pos'), wrap((req, res) => {
    const q = `%${req.query.q || ''}%`;
    res.json(attachUnits(db.prepare(
      `SELECT ${PCOLS},COALESCE(s.qty,0) qty FROM products p LEFT JOIN stock s ON s.product_id=p.id AND s.branch_id=?
       WHERE p.active=1 AND (p.name LIKE ? OR p.barcode LIKE ? OR p.category LIKE ? OR p.plu LIKE ?) ORDER BY p.name`
    ).all(req.branchId, q, q, q, q)));
  }));
  app.get('/api/barcode/next', auth, need('products.edit'), wrap((req, res) => {
    let seq = Number(db.prepare("SELECT value FROM settings WHERE key='barcode_seq'").get()?.value || 0);
    let code;
    do {
      seq++; code = '99' + String(seq).padStart(10, '0');
    } while (db.prepare('SELECT 1 FROM products WHERE barcode=? UNION SELECT 1 FROM product_units WHERE barcode=?').get(code, code));
    db.prepare("INSERT INTO settings(key,value) VALUES('barcode_seq',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(seq));
    res.json({ barcode: code });
  }));
  app.post('/api/products', auth, need('products.edit'), wrap((req, res) => {
    const b = cleanBody(req.body);
    const id = tx(() => {
      const r = db.prepare('INSERT INTO products(name,category,barcode,plu,price,cost,qty,min_qty,expiry_date,track_serial,base_unit) VALUES(?,?,?,?,?,?,0,?,?,?,?)')
        .run(b.name, b.category, b.barcode, b.plu, b.price, b.cost, b.min_qty, b.expiry, b.track, b.base_unit);
      const pid = Number(r.lastInsertRowid);
      writeUnits(pid, b.units);
      if (!b.track && b.qty) setStock(pid, req.branchId, b.qty);
      return pid;
    });
    res.json({ id });
  }));
  app.put('/api/products/:id', auth, need('products.edit'), wrap((req, res) => {
    const id = Number(req.params.id);
    const old = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(id);
    if (!old) throw Object.assign(new Error('غير موجود'), { status: 404 });
    const b = cleanBody(req.body, id);
    if (!!old.track_serial !== !!b.track) {
      const stockSum = db.prepare('SELECT COALESCE(SUM(qty),0) v FROM stock WHERE product_id=?').get(id).v;
      if (stockSum !== 0 || db.prepare('SELECT 1 FROM serials WHERE product_id=?').get(id))
        throw bad('لا يمكن تغيير تتبع السيريال لمنتج له مخزون أو سيريالات');
    }
    tx(() => {
      db.prepare('UPDATE products SET name=?,category=?,barcode=?,plu=?,price=?,cost=?,min_qty=?,expiry_date=?,track_serial=?,base_unit=? WHERE id=?')
        .run(b.name, b.category, b.barcode, b.plu, b.price, b.cost, b.min_qty, b.expiry, b.track, b.base_unit, id);
      writeUnits(id, b.units);
      if (!b.track && b.qty !== null) setStock(id, req.branchId, b.qty);
    });
    res.json({ ok: true });
  }));
  app.delete('/api/products/:id', auth, adminOnly, wrap((req, res) => {
    db.prepare('UPDATE products SET active=0 WHERE id=?').run(req.params.id); // soft delete keeps history
    res.json({ ok: true });
  }));

  // ---------- serial numbers ----------
  app.get('/api/products/:id/serials', auth, need('serials', 'pos'), wrap((req, res) => {
    const status = req.query.status || 'in_stock';
    const branch = req.query.branch ? Number(req.query.branch) : req.branchId;
    res.json(db.prepare('SELECT id,serial,status,branch_id FROM serials WHERE product_id=? AND status=? AND branch_id=? ORDER BY serial LIMIT 3000')
      .all(req.params.id, status, branch));
  }));
  app.post('/api/products/:id/serials', auth, need('serials'), wrap((req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(req.params.id);
    if (!p) throw bad('منتج غير موجود');
    if (!p.track_serial) throw bad('هذا المنتج غير مفعّل لتتبع السيريال');
    const list = [...new Set((Array.isArray(req.body.serials) ? req.body.serials : String(req.body.serials || '').split(/[\s,;]+/)).map(s => String(s).trim()).filter(Boolean))];
    if (!list.length) throw bad('أدخل رقم سيريال واحد على الأقل');
    tx(() => {
      for (const s of list) {
        if (db.prepare('SELECT 1 FROM serials WHERE product_id=? AND serial=?').get(p.id, s)) throw bad(`السيريال موجود مسبقاً: ${s}`);
        const r = db.prepare('INSERT INTO serials(product_id,serial,branch_id) VALUES(?,?,?)').run(p.id, s, req.branchId);
        serialLog(Number(r.lastInsertRowid), 'received', null, req.branchId, 'إدخال يدوي');
      }
      addStock(p.id, req.branchId, list.length);
    });
    res.json({ added: list.length });
  }));
  app.get('/api/serials/lookup', auth, need('serials'), wrap((req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json([]);
    const rows = db.prepare(
      `SELECT s.*,p.name product,b.name branch,sa.created_at sale_date,COALESCE(c.name,'زبون نقدي') customer
       FROM serials s JOIN products p ON p.id=s.product_id LEFT JOIN branches b ON b.id=s.branch_id
       LEFT JOIN sales sa ON sa.id=s.sale_id LEFT JOIN customers c ON c.id=sa.customer_id
       WHERE s.serial LIKE ? ORDER BY s.id DESC LIMIT 50`).all(`%${q}%`);
    for (const r of rows) r.log = db.prepare('SELECT l.event,l.ref_id,l.note,l.created_at,b.name branch FROM serial_log l LEFT JOIN branches b ON b.id=l.branch_id WHERE l.serial_id=? ORDER BY l.id').all(r.id);
    res.json(rows);
  }));

  // ---------- customers ----------
  app.get('/api/customers', auth, need('customers', 'pos'), wrap((req, res) => {
    const q = String(req.query.q || '').toLowerCase();
    res.json(customerDebts().filter(c => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q)));
  }));
  app.post('/api/customers', auth, need('customers'), wrap((req, res) => {
    const { name, phone = '', address = '' } = req.body || {};
    if (!String(name || '').trim()) throw bad('اسم العميل مطلوب');
    const r = db.prepare('INSERT INTO customers(name,phone,address) VALUES(?,?,?)').run(name.trim(), phone, address);
    res.json({ id: Number(r.lastInsertRowid) });
  }));
  app.put('/api/customers/:id', auth, need('customers'), wrap((req, res) => {
    const { name, phone = '', address = '' } = req.body || {};
    if (!String(name || '').trim()) throw bad('اسم العميل مطلوب');
    db.prepare('UPDATE customers SET name=?,phone=?,address=? WHERE id=?').run(name.trim(), phone, address, req.params.id);
    res.json({ ok: true });
  }));
  app.delete('/api/customers/:id', auth, adminOnly, wrap((req, res) => {
    const [c] = customerDebts(req.params.id);
    if (c && c.debt > 0.001) throw bad('لا يمكن حذف عميل عليه دين');
    tx(() => {
      db.prepare('UPDATE sales SET customer_id=NULL WHERE customer_id=?').run(req.params.id);
      db.prepare('DELETE FROM debt_payments WHERE customer_id=?').run(req.params.id);
      db.prepare('DELETE FROM customers WHERE id=?').run(req.params.id);
    });
    res.json({ ok: true });
  }));

  // ---------- suppliers ----------
  app.get('/api/suppliers', auth, need('suppliers', 'purchases'), wrap((req, res) => res.json(supplierBalances())));
  app.post('/api/suppliers', auth, need('suppliers'), wrap((req, res) => {
    const { name, phone = '', address = '' } = req.body || {};
    if (!String(name || '').trim()) throw bad('اسم المورد مطلوب');
    const r = db.prepare('INSERT INTO suppliers(name,phone,address) VALUES(?,?,?)').run(name.trim(), phone, address);
    res.json({ id: Number(r.lastInsertRowid) });
  }));
  app.put('/api/suppliers/:id', auth, need('suppliers'), wrap((req, res) => {
    const { name, phone = '', address = '' } = req.body || {};
    if (!String(name || '').trim()) throw bad('اسم المورد مطلوب');
    db.prepare('UPDATE suppliers SET name=?,phone=?,address=? WHERE id=?').run(name.trim(), phone, address, req.params.id);
    res.json({ ok: true });
  }));
  app.delete('/api/suppliers/:id', auth, adminOnly, wrap((req, res) => {
    if (db.prepare('SELECT 1 FROM purchases WHERE supplier_id=? LIMIT 1').get(req.params.id)) throw bad('لا يمكن حذف مورد لديه فواتير شراء');
    db.prepare('DELETE FROM suppliers WHERE id=?').run(req.params.id);
    res.json({ ok: true });
  }));
  app.get('/api/suppliers/:id/statement', auth, need('suppliers'), wrap((req, res) => {
    const [s] = supplierBalances(req.params.id);
    if (!s) throw Object.assign(new Error('غير موجود'), { status: 404 });
    res.json({
      supplier: s,
      purchases: db.prepare('SELECT id,total,paid,created_at FROM purchases WHERE supplier_id=? ORDER BY id DESC').all(req.params.id),
      payments: db.prepare('SELECT id,amount,note,created_at FROM supplier_payments WHERE supplier_id=? ORDER BY id DESC').all(req.params.id),
    });
  }));
  app.post('/api/suppliers/:id/payments', auth, need('suppliers'), wrap((req, res) => {
    const amount = round2(req.body.amount);
    const [s] = supplierBalances(req.params.id);
    if (!s) throw bad('المورد غير موجود');
    if (!(amount > 0)) throw bad('المبلغ غير صحيح');
    if (amount > s.balance + 0.001) throw bad(`المبلغ أكبر من المستحق (${s.balance})`);
    db.prepare('INSERT INTO supplier_payments(supplier_id,amount,note) VALUES(?,?,?)').run(req.params.id, amount, String(req.body.note || ''));
    res.json({ ok: true, remaining: round2(s.balance - amount) });
  }));
};
module.exports.productWithStock = productWithStock;
