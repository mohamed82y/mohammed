'use strict';
const { db, wrap, bad, tx, need, hashPassword, getSettings, ROLES } = require('../lib');

module.exports = (app, auth) => {
  const adminOnly = need('*');

  // ---------- settings ----------
  app.get('/api/settings', auth, wrap((req, res) => res.json(getSettings())));
  app.put('/api/settings', auth, adminOnly, wrap((req, res) => {
    const allowed = ['store_name', 'currency', 'low_stock_default', 'expiry_days', 'receipt_footer', 'phone_country_code', 'scale_prefix', 'scale_mode'];
    if ('scale_mode' in req.body && !['weight', 'price'].includes(req.body.scale_mode)) throw bad('نوع الميزان غير صحيح');
    tx(() => {
      for (const k of allowed) if (k in req.body)
        db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(req.body[k]));
    });
    res.json(getSettings());
  }));

  // ---------- branches ----------
  app.get('/api/branches', auth, wrap((req, res) => res.json(db.prepare('SELECT * FROM branches ORDER BY id').all())));
  app.post('/api/branches', auth, adminOnly, wrap((req, res) => {
    const name = String(req.body.name || '').trim();
    if (!name) throw bad('اسم الفرع مطلوب');
    const r = db.prepare('INSERT INTO branches(name,address) VALUES(?,?)').run(name, String(req.body.address || ''));
    res.json({ id: Number(r.lastInsertRowid) });
  }));
  app.put('/api/branches/:id', auth, adminOnly, wrap((req, res) => {
    const id = Number(req.params.id);
    const name = String(req.body.name || '').trim();
    if (!name) throw bad('اسم الفرع مطلوب');
    const active = req.body.active === 0 || req.body.active === false ? 0 : 1;
    if (id === 1 && !active) throw bad('لا يمكن تعطيل الفرع الرئيسي');
    if (!active && db.prepare('SELECT 1 FROM users WHERE branch_id=? AND active=1').get(id)) throw bad('يوجد مستخدمون فعالون في هذا الفرع، انقلهم أولاً');
    db.prepare('UPDATE branches SET name=?,address=?,active=? WHERE id=?').run(name, String(req.body.address || ''), active, id);
    res.json({ ok: true });
  }));

  // ---------- users ----------
  app.get('/api/users', auth, adminOnly, wrap((req, res) => {
    res.json(db.prepare('SELECT u.id,u.username,u.name,u.role,u.active,u.branch_id,b.name branch FROM users u LEFT JOIN branches b ON b.id=u.branch_id ORDER BY u.id').all());
  }));
  app.post('/api/users', auth, adminOnly, wrap((req, res) => {
    const { username, name, password, role = 'cashier', branch_id = 1 } = req.body || {};
    if (!username || !name || !password || String(password).length < 6) throw bad('أكمل البيانات (كلمة المرور 6 أحرف على الأقل)');
    if (!ROLES[role]) throw bad('صلاحية غير صحيحة');
    if (!db.prepare('SELECT 1 FROM branches WHERE id=? AND active=1').get(Number(branch_id))) throw bad('فرع غير صحيح');
    try {
      const r = db.prepare('INSERT INTO users(username,name,password_hash,role,branch_id) VALUES(?,?,?,?,?)')
        .run(String(username).trim(), String(name).trim(), hashPassword(String(password)), role, Number(branch_id));
      res.json({ id: Number(r.lastInsertRowid) });
    } catch (e) { if (/UNIQUE/.test(e.message)) throw bad('اسم المستخدم موجود مسبقاً'); throw e; }
  }));
  app.put('/api/users/:id', auth, adminOnly, wrap((req, res) => {
    const { name, role, active, password, branch_id } = req.body || {};
    const id = Number(req.params.id);
    if (id === req.user.id && (active === 0 || active === false || (role && role !== 'admin')))
      throw bad('لا يمكنك تعطيل حسابك أو تغيير صلاحيتك');
    if (role && !ROLES[role]) throw bad('صلاحية غير صحيحة');
    if (branch_id != null && !db.prepare('SELECT 1 FROM branches WHERE id=? AND active=1').get(Number(branch_id))) throw bad('فرع غير صحيح');
    tx(() => {
      if (name) db.prepare('UPDATE users SET name=? WHERE id=?').run(name, id);
      if (role) db.prepare('UPDATE users SET role=? WHERE id=?').run(role, id);
      if (branch_id != null) db.prepare('UPDATE users SET branch_id=? WHERE id=?').run(Number(branch_id), id);
      if (active != null) db.prepare('UPDATE users SET active=? WHERE id=?').run(active ? 1 : 0, id);
      if (password) {
        if (String(password).length < 6) throw bad('كلمة المرور قصيرة');
        db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(String(password)), id);
      }
    });
    if (id !== req.user.id) req.app.locals.dropSessions?.(id); // force re-login so new role/branch applies
    res.json({ ok: true });
  }));

  // ---------- audit log ----------
  app.get('/api/audit', auth, adminOnly, wrap((req, res) => {
    const q = `%${req.query.q || ''}%`;
    const user = req.query.user ? String(req.query.user) : null;
    const rows = db.prepare(
      `SELECT a.*,b.name branch FROM audit_log a LEFT JOIN branches b ON b.id=a.branch_id
       WHERE (a.action LIKE ? OR a.details LIKE ?) AND (? IS NULL OR a.username=?)
         AND (? IS NULL OR date(a.created_at)>=date(?)) AND (? IS NULL OR date(a.created_at)<=date(?))
       ORDER BY a.id DESC LIMIT 500`
    ).all(q, q, user, user, req.query.from || null, req.query.from || null, req.query.to || null, req.query.to || null);
    res.json(rows);
  }));
};
