'use strict';
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const L = require('./lib');
const { db, wrap, bad, can, permsOf, need, getSettings, checkPassword, ROLES } = L;

const PORT = process.env.PORT || 3000;
const app = express();
app.use(express.json({ limit: '2mb' }));

const sessions = new Map(); // token -> { user, exp }
const SESSION_MS = 1000 * 60 * 60 * 12;

app.locals.dropSessions = id => { for (const [t, v] of sessions) if (v.user.id === id) sessions.delete(t); };

// ---------- audit log ----------
const LABELS = [
  [/^POST \/api\/sales$/, 'إنشاء فاتورة بيع'], [/^POST \/api\/returns$/, 'تسجيل مرتجع'],
  [/^POST \/api\/purchases$/, 'إنشاء فاتورة شراء'], [/^POST \/api\/transfers$/, 'تحويل مخزون بين الفروع'],
  [/^POST \/api\/products\/\d+\/serials$/, 'إضافة أرقام سيريال'],
  [/^POST \/api\/products$/, 'إضافة منتج'], [/^PUT \/api\/products\//, 'تعديل منتج'], [/^DELETE \/api\/products\//, 'حذف منتج'],
  [/^POST \/api\/customers\/\d+\/payments$/, 'تسديد دين عميل'], [/^POST \/api\/customers$/, 'إضافة عميل'],
  [/^PUT \/api\/customers\//, 'تعديل عميل'], [/^DELETE \/api\/customers\//, 'حذف عميل'],
  [/^POST \/api\/suppliers\/\d+\/payments$/, 'تسديد دفعة لمورد'], [/^POST \/api\/suppliers$/, 'إضافة مورد'],
  [/^PUT \/api\/suppliers\//, 'تعديل مورد'], [/^DELETE \/api\/suppliers\//, 'حذف مورد'],
  [/^POST \/api\/expenses$/, 'إضافة مصروف'], [/^DELETE \/api\/expenses\//, 'حذف مصروف'],
  [/^POST \/api\/cheques\/\d+\/cash$/, 'صرف شيك'], [/^POST \/api\/cheques\/\d+\/return$/, 'إرجاع شيك'],
  [/^POST \/api\/cheques$/, 'إضافة شيك'], [/^PUT \/api\/cheques\//, 'تعديل شيك'], [/^DELETE \/api\/cheques\//, 'حذف شيك'],
  [/^POST \/api\/currencies$/, 'حفظ عملة'], [/^DELETE \/api\/currencies\//, 'حذف عملة'],
  [/^POST \/api\/branches$/, 'إضافة فرع'], [/^PUT \/api\/branches\//, 'تعديل فرع'],
  [/^POST \/api\/users$/, 'إضافة مستخدم'], [/^PUT \/api\/users\//, 'تعديل مستخدم'],
  [/^PUT \/api\/settings$/, 'تعديل الإعدادات'], [/^POST \/api\/logout$/, 'تسجيل خروج'],
];
function audit(user, branchId, action, details = '', status = 200) {
  try {
    db.prepare('INSERT INTO audit_log(user_id,username,branch_id,action,details,status) VALUES(?,?,?,?,?,?)')
      .run(user?.id ?? null, user?.username ?? '', branchId ?? null, action, String(details).slice(0, 600), status);
  } catch (e) { console.error('audit failed', e.message); }
}
function redact(body) {
  if (!body || typeof body !== 'object') return '';
  const c = JSON.parse(JSON.stringify(body));
  if ('password' in c) c.password = '***';
  return JSON.stringify(c);
}

// ---------- auth ----------
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(String(username || ''));
  if (!u || !checkPassword(String(password || ''), u.password_hash)) {
    audit({ username: String(username || '') }, null, 'محاولة دخول فاشلة', '', 401);
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  const user = { id: u.id, username: u.username, name: u.name, role: u.role, branch_id: u.branch_id || 1 };
  sessions.set(token, { user, exp: Date.now() + SESSION_MS });
  audit(user, user.branch_id, 'تسجيل دخول');
  res.json({ token, user });
});

function branchOf(req) {
  const h = Number(req.headers['x-branch']);
  if (h && can(req.user, '*') && db.prepare('SELECT 1 FROM branches WHERE id=? AND active=1').get(h)) return h;
  return req.user.branch_id || 1;
}
function auth(req, res, next) {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  const s = sessions.get(t);
  if (!s || s.exp < Date.now()) { sessions.delete(t); return res.status(401).json({ error: 'انتهت الجلسة' }); }
  req.user = s.user; req.token = t; req.branchId = branchOf(req);
  if (req.method !== 'GET' && !req.path.startsWith('/audit')) {
    const key = `${req.method} ${req.baseUrl}${req.path}`;
    const label = (LABELS.find(([re]) => re.test(key)) || [])[1] || key;
    res.on('finish', () => audit(req.user, req.branchId, label, redact(req.body), res.statusCode));
  }
  next();
}

app.post('/api/logout', auth, (req, res) => { sessions.delete(req.token); res.json({ ok: true }); });
app.get('/api/me', auth, wrap((req, res) => {
  const branches = db.prepare('SELECT id,name FROM branches WHERE active=1 ORDER BY id').all();
  res.json({
    user: req.user, settings: getSettings(), perms: permsOf(req.user), branches,
    branch: branches.find(b => b.id === req.branchId) || branches[0],
    roles: Object.fromEntries(Object.entries(ROLES).map(([k, v]) => [k, v.label])),
  });
}));
app.post('/api/audit/event', auth, wrap((req, res) => {
  audit(req.user, req.branchId, String(req.body.event || '').slice(0, 80), String(req.body.detail || ''));
  res.json({ ok: true });
}));

// ---------- feature routes ----------
require('./routes/catalog')(app, auth);
require('./routes/sales')(app, auth);
require('./routes/finance')(app, auth);
require('./routes/admin')(app, auth);

app.use('/api', (req, res) => res.status(404).json({ error: 'غير موجود' }));
app.use(express.static(path.join(__dirname, 'public')));

if (require.main === module) {
  app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}  (admin / admin123)`));
}
module.exports = app;
