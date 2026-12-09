'use strict';
const L = require('../lib');
const { db, wrap, bad, tx, need, round2, getSettings, customerDebts, supplierBalances, currencyRate, todayStr, branchScope } = L;

const isDate = s => /^\d{4}-\d\d-\d\d$/.test(String(s || '')) && !isNaN(Date.parse(s));

module.exports = (app, auth) => {
  const adminOnly = need('*');

  // ---------- dashboard ----------
  app.get('/api/dashboard', auth, need('dashboard'), wrap((req, res) => {
    const b = req.branchId, s = getSettings();
    const expDays = Number(s.expiry_days || 30) | 0;
    const one = (sql, ...p) => db.prepare(sql).get(...p);
    const today = "date(created_at)=date('now','localtime')";
    const d = customerDebts();
    res.json({
      total_products: one('SELECT COUNT(*) c FROM products WHERE active=1').c,
      sales_today: round2(one(`SELECT COALESCE(SUM(total),0) v FROM sales WHERE branch_id=? AND ${today}`, b).v
        - one(`SELECT COALESCE(SUM(total),0) v FROM returns WHERE branch_id=? AND ${today}`, b).v),
      invoices_today: one(`SELECT COUNT(*) c FROM sales WHERE branch_id=? AND ${today}`, b).c,
      total_customers: one('SELECT COUNT(*) c FROM customers').c,
      low_stock_count: one('SELECT COUNT(*) c FROM products p LEFT JOIN stock s ON s.product_id=p.id AND s.branch_id=? WHERE p.active=1 AND COALESCE(s.qty,0)<=p.min_qty', b).c,
      expiring_count: one(
        `SELECT COUNT(*) c FROM products WHERE active=1 AND expiry_date IS NOT NULL AND expiry_date<>'' AND date(expiry_date)<=date('now','localtime','+${expDays} day')`).c,
      cheques_due: one("SELECT COUNT(*) c FROM cheques WHERE status='pending' AND date(due_date)<=date('now','localtime','+7 day')").c,
      total_invoices: one('SELECT COUNT(*) c FROM sales WHERE branch_id=?', b).c,
      total_revenue: one('SELECT COALESCE(SUM(total),0) v FROM sales WHERE branch_id=?', b).v,
      debts_total: round2(d.reduce((a, x) => a + x.debt, 0)),
      debts_count: d.filter(x => x.debt > 0.001).length,
      low_stock: db.prepare(
        `SELECT p.id,p.name,p.category,COALESCE(s.qty,0) qty FROM products p LEFT JOIN stock s ON s.product_id=p.id AND s.branch_id=?
         WHERE p.active=1 AND COALESCE(s.qty,0)<=p.min_qty ORDER BY qty LIMIT 8`).all(b),
      recent_sales: db.prepare(
        `SELECT s.id,s.total,s.created_at,COALESCE(c.name,'زبون نقدي') customer FROM sales s LEFT JOIN customers c ON c.id=s.customer_id
         WHERE s.branch_id=? ORDER BY s.id DESC LIMIT 8`).all(b),
    });
  }));

  // ---------- debts ----------
  app.get('/api/debts', auth, need('debts'), wrap((req, res) => {
    res.json(customerDebts().filter(c => c.debt > 0.001).sort((a, b) => b.debt - a.debt));
  }));
  app.get('/api/customers/:id/statement', auth, need('customers', 'debts'), wrap((req, res) => {
    const [c] = customerDebts(req.params.id);
    if (!c) throw Object.assign(new Error('غير موجود'), { status: 404 });
    res.json({
      customer: c,
      sales: db.prepare('SELECT id,total,paid,created_at FROM sales WHERE customer_id=? ORDER BY id DESC').all(req.params.id),
      payments: db.prepare('SELECT id,amount,note,created_at,currency,foreign_amount FROM debt_payments WHERE customer_id=? ORDER BY id DESC').all(req.params.id),
    });
  }));
  app.post('/api/customers/:id/payments', auth, need('debts'), wrap((req, res) => {
    const [c] = customerDebts(req.params.id);
    if (!c) throw bad('العميل غير موجود');
    const raw = Number(req.body.amount);
    if (!(raw > 0)) throw bad('المبلغ غير صحيح');
    const cur = req.body.currency ? String(req.body.currency) : '';
    const rate = cur ? currencyRate(cur) : 1;
    let base = round2(raw * rate);
    if (cur && c.debt - base <= 0.05 && c.debt - base >= -0.05) base = c.debt; // rounding of foreign amounts
    if (base > c.debt + 0.001) throw bad(`المبلغ أكبر من الدين (${c.debt})`);
    db.prepare('INSERT INTO debt_payments(customer_id,amount,note,currency,rate,foreign_amount) VALUES(?,?,?,?,?,?)')
      .run(req.params.id, base, String(req.body.note || ''), cur, rate, cur ? raw : 0);
    res.json({ ok: true, paid: base, remaining: round2(c.debt - base) });
  }));

  // ---------- currencies ----------
  app.get('/api/currencies', auth, wrap((req, res) => res.json(db.prepare('SELECT * FROM currencies ORDER BY code').all())));
  app.post('/api/currencies', auth, adminOnly, wrap((req, res) => {
    const code = String(req.body.code || '').trim().toUpperCase();
    const rate = Number(req.body.rate);
    if (!/^[A-Z]{2,5}$/.test(code)) throw bad('رمز العملة بالإنجليزية (مثال USD)');
    if (!String(req.body.name || '').trim()) throw bad('اسم العملة مطلوب');
    if (!(rate > 0)) throw bad('سعر الصرف يجب أن يكون أكبر من صفر');
    db.prepare('INSERT INTO currencies(code,name,symbol,rate) VALUES(?,?,?,?) ON CONFLICT(code) DO UPDATE SET name=excluded.name,symbol=excluded.symbol,rate=excluded.rate')
      .run(code, String(req.body.name).trim(), String(req.body.symbol || ''), rate);
    res.json({ ok: true });
  }));
  app.delete('/api/currencies/:code', auth, adminOnly, wrap((req, res) => {
    db.prepare('DELETE FROM currencies WHERE code=?').run(req.params.code);
    res.json({ ok: true });
  }));

  // ---------- cheques ----------
  function chequeBody(b) {
    const direction = b.direction === 'out' ? 'out' : b.direction === 'in' ? 'in' : null;
    if (!direction) throw bad('حدد نوع الشيك (وارد/صادر)');
    const number = String(b.number || '').trim();
    const amount = round2(b.amount);
    if (!number) throw bad('رقم الشيك مطلوب');
    if (!(amount > 0)) throw bad('مبلغ الشيك غير صحيح');
    if (!isDate(b.due_date)) throw bad('تاريخ الاستحقاق غير صحيح');
    const cur = b.currency ? String(b.currency) : '';
    if (cur) currencyRate(cur);
    let party_type = ['customer', 'supplier'].includes(b.party_type) ? b.party_type : 'other';
    let party_id = null, party_name = String(b.party_name || '').trim();
    if (party_type === 'customer' || party_type === 'supplier') {
      const row = db.prepare(`SELECT id,name FROM ${party_type === 'customer' ? 'customers' : 'suppliers'} WHERE id=?`).get(Number(b.party_id));
      if (!row) throw bad('اختر الجهة من القائمة');
      party_id = row.id; party_name = row.name;
    }
    if (!party_name) throw bad('اسم الجهة مطلوب');
    return [direction, number, String(b.bank || ''), party_type, party_id, party_name, amount, cur, b.due_date, String(b.note || '')];
  }
  app.get('/api/cheques', auth, need('cheques'), wrap((req, res) => {
    const { status, direction } = req.query;
    res.json(db.prepare(
      `SELECT c.*,b.name branch FROM cheques c LEFT JOIN branches b ON b.id=c.branch_id
       WHERE (? IS NULL OR c.status=?) AND (? IS NULL OR c.direction=?) ORDER BY (c.status='pending') DESC,c.due_date ASC,c.id DESC LIMIT 500`
    ).all(status || null, status || null, direction || null, direction || null));
  }));
  app.post('/api/cheques', auth, need('cheques'), wrap((req, res) => {
    const r = db.prepare('INSERT INTO cheques(direction,number,bank,party_type,party_id,party_name,amount,currency,due_date,note,branch_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(...chequeBody(req.body), req.branchId);
    res.json({ id: Number(r.lastInsertRowid) });
  }));
  app.put('/api/cheques/:id', auth, need('cheques'), wrap((req, res) => {
    const ch = db.prepare('SELECT * FROM cheques WHERE id=?').get(req.params.id);
    if (!ch) throw Object.assign(new Error('غير موجود'), { status: 404 });
    if (ch.status !== 'pending') throw bad('لا يمكن تعديل شيك تمت معالجته');
    db.prepare('UPDATE cheques SET direction=?,number=?,bank=?,party_type=?,party_id=?,party_name=?,amount=?,currency=?,due_date=?,note=? WHERE id=?')
      .run(...chequeBody(req.body), req.params.id);
    res.json({ ok: true });
  }));
  app.post('/api/cheques/:id/cash', auth, need('cheques'), wrap((req, res) => {
    const out = tx(() => {
      const ch = db.prepare('SELECT * FROM cheques WHERE id=?').get(req.params.id);
      if (!ch) throw Object.assign(new Error('غير موجود'), { status: 404 });
      if (ch.status !== 'pending') throw bad('تمت معالجة هذا الشيك مسبقاً');
      const rate = ch.currency ? currencyRate(ch.currency) : 1;
      const base = round2(ch.amount * rate);
      let applied = 0;
      if (ch.direction === 'in' && ch.party_type === 'customer') {
        const debt = (customerDebts(ch.party_id)[0] || { debt: 0 }).debt;
        applied = round2(Math.min(base, Math.max(debt, 0)));
        if (applied > 0) db.prepare('INSERT INTO debt_payments(customer_id,amount,note,currency,rate,foreign_amount) VALUES(?,?,?,?,?,?)')
          .run(ch.party_id, applied, `شيك رقم ${ch.number}`, ch.currency, rate, ch.currency ? ch.amount : 0);
      } else if (ch.direction === 'out' && ch.party_type === 'supplier') {
        const bal = (supplierBalances(ch.party_id)[0] || { balance: 0 }).balance;
        applied = round2(Math.min(base, Math.max(bal, 0)));
        if (applied > 0) db.prepare('INSERT INTO supplier_payments(supplier_id,amount,note) VALUES(?,?,?)').run(ch.party_id, applied, `شيك رقم ${ch.number}`);
      }
      db.prepare("UPDATE cheques SET status='cashed',applied=?,settled_at=datetime('now','localtime') WHERE id=?").run(applied, ch.id);
      return { applied, base };
    });
    res.json(out);
  }));
  app.post('/api/cheques/:id/return', auth, need('cheques'), wrap((req, res) => {
    const ch = db.prepare('SELECT status FROM cheques WHERE id=?').get(req.params.id);
    if (!ch) throw Object.assign(new Error('غير موجود'), { status: 404 });
    if (ch.status !== 'pending') throw bad('تمت معالجة هذا الشيك مسبقاً');
    db.prepare("UPDATE cheques SET status='returned',settled_at=datetime('now','localtime') WHERE id=?").run(req.params.id);
    res.json({ ok: true });
  }));
  app.delete('/api/cheques/:id', auth, adminOnly, wrap((req, res) => {
    const ch = db.prepare('SELECT status FROM cheques WHERE id=?').get(req.params.id);
    if (ch && ch.status !== 'pending') throw bad('لا يمكن حذف شيك تمت معالجته');
    db.prepare('DELETE FROM cheques WHERE id=?').run(req.params.id);
    res.json({ ok: true });
  }));

  // ---------- expenses ----------
  app.get('/api/expenses', auth, need('expenses'), wrap((req, res) => {
    const { from, to } = req.query, br = branchScope(req);
    const rows = db.prepare(
      `SELECT e.*,b.name branch FROM expenses e LEFT JOIN branches b ON b.id=e.branch_id
       WHERE (?=0 OR e.branch_id=?) AND (? IS NULL OR date(e.created_at)>=date(?)) AND (? IS NULL OR date(e.created_at)<=date(?))
       ORDER BY e.id DESC LIMIT 500`).all(br, br, from || null, from || null, to || null, to || null);
    res.json({ rows, total: round2(rows.reduce((a, r) => a + r.amount, 0)) });
  }));
  app.post('/api/expenses', auth, need('expenses'), wrap((req, res) => {
    const title = String(req.body.title || '').trim();
    const amount = round2(req.body.amount);
    if (!title) throw bad('البيان مطلوب');
    if (!(amount > 0)) throw bad('المبلغ غير صحيح');
    const r = db.prepare('INSERT INTO expenses(title,category,amount,branch_id) VALUES(?,?,?,?)').run(title, String(req.body.category || ''), amount, req.branchId);
    res.json({ id: Number(r.lastInsertRowid) });
  }));
  app.delete('/api/expenses/:id', auth, adminOnly, wrap((req, res) => {
    db.prepare('DELETE FROM expenses WHERE id=?').run(req.params.id);
    res.json({ ok: true });
  }));

  // ---------- reports ----------
  app.get('/api/reports', auth, need('reports'), wrap((req, res) => {
    const today = todayStr();
    const from = isDate(req.query.from) ? req.query.from : today.slice(0, 8) + '01';
    const to = isDate(req.query.to) ? req.query.to : today;
    const br = branchScope(req);
    const A = [from, to, br, br];
    const rng = a => `date(${a}.created_at)>=date(?) AND date(${a}.created_at)<=date(?) AND (?=0 OR ${a}.branch_id=?)`;
    const summary = db.prepare(`SELECT COUNT(*) invoices,COALESCE(SUM(total),0) revenue,COALESCE(SUM(discount),0) discounts,COALESCE(SUM(total-paid),0) credit FROM sales s WHERE ${rng('s')}`).get(...A);
    const profit = db.prepare(`SELECT COALESCE(SUM((i.price-i.cost)*i.qty),0) v FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE ${rng('s')}`).get(...A).v;
    const daily = db.prepare(`SELECT date(created_at) day,COUNT(*) invoices,SUM(total) total FROM sales s WHERE ${rng('s')} GROUP BY day ORDER BY day`).all(...A);
    const top = db.prepare(`SELECT i.name,SUM(i.qty*i.factor) qty,SUM(i.qty*i.price) total FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE ${rng('s')} GROUP BY i.name ORDER BY total DESC LIMIT 10`).all(...A);
    const collected = db.prepare('SELECT COALESCE(SUM(amount),0) v FROM debt_payments WHERE date(created_at)>=date(?) AND date(created_at)<=date(?)').get(from, to).v;
    const stock = db.prepare('SELECT COALESCE(SUM(st.qty*p.cost),0) cost_value,COALESCE(SUM(st.qty*p.price),0) sale_value FROM stock st JOIN products p ON p.id=st.product_id WHERE p.active=1 AND (?=0 OR st.branch_id=?)').get(br, br);
    const rr = db.prepare(
      `SELECT COALESCE(SUM(r.total),0) total FROM returns r WHERE ${rng('r')}`).get(...A);
    const lost = db.prepare(
      `SELECT COALESCE(SUM(ri.refund-ri.cost*ri.qty),0) v FROM return_items ri JOIN returns r ON r.id=ri.return_id WHERE ${rng('r')}`).get(...A).v;
    const exp = db.prepare(`SELECT COALESCE(SUM(amount),0) v FROM expenses e WHERE ${rng('e')}`).get(...A).v;
    const gross = round2(profit - summary.discounts - lost);
    const payables = round2(supplierBalances().reduce((a, x) => a + x.balance, 0));
    const cur = new Map();
    const bump = (code, f, b) => { const c = cur.get(code) || { code, foreign: 0, base: 0 }; c.foreign = round2(c.foreign + f); c.base = round2(c.base + b); cur.set(code, c); };
    for (const r of db.prepare(`SELECT pay_currency code,SUM(pay_foreign) f,SUM(paid) b FROM sales s WHERE pay_currency<>'' AND ${rng('s')} GROUP BY pay_currency`).all(...A)) bump(r.code, r.f, r.b);
    for (const r of db.prepare("SELECT currency code,SUM(foreign_amount) f,SUM(amount) b FROM debt_payments WHERE currency<>'' AND date(created_at)>=date(?) AND date(created_at)<=date(?) GROUP BY currency").all(from, to)) bump(r.code, r.f, r.b);
    res.json({
      from, to, branch: br,
      summary: { ...summary, returns: round2(rr.total), net_sales: round2(summary.revenue - rr.total), gross_profit: gross, expenses: round2(exp), profit: round2(gross - exp), debt_collected: collected, payables },
      daily, top, stock, by_currency: [...cur.values()],
    });
  }));
};
