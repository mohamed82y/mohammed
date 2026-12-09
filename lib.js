'use strict';
// Shared pieces: database + migrations, permissions, helpers.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data.db');
const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

// ---------- migrations (safe to run on an existing database) ----------
function addColumn(table, col, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some(r => r.name === col))
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
db.exec(`
CREATE TABLE IF NOT EXISTS branches(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, address TEXT DEFAULT '', active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS stock(
  product_id INTEGER NOT NULL REFERENCES products(id), branch_id INTEGER NOT NULL REFERENCES branches(id),
  qty REAL NOT NULL DEFAULT 0, PRIMARY KEY(product_id, branch_id));
CREATE TABLE IF NOT EXISTS product_units(
  id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL, factor REAL NOT NULL, price REAL NOT NULL, barcode TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS serials(
  id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products(id),
  serial TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'in_stock', branch_id INTEGER NOT NULL DEFAULT 1,
  purchase_id INTEGER, sale_id INTEGER, sale_item_id INTEGER, sold_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), UNIQUE(product_id, serial));
CREATE TABLE IF NOT EXISTS serial_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT, serial_id INTEGER NOT NULL REFERENCES serials(id),
  event TEXT NOT NULL, ref_id INTEGER, branch_id INTEGER, note TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS currencies(
  code TEXT PRIMARY KEY, name TEXT NOT NULL, symbol TEXT DEFAULT '', rate REAL NOT NULL);
CREATE TABLE IF NOT EXISTS cheques(
  id INTEGER PRIMARY KEY AUTOINCREMENT, direction TEXT NOT NULL, number TEXT NOT NULL, bank TEXT DEFAULT '',
  party_type TEXT NOT NULL DEFAULT 'other', party_id INTEGER, party_name TEXT DEFAULT '',
  amount REAL NOT NULL, currency TEXT DEFAULT '', due_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  note TEXT DEFAULT '', branch_id INTEGER NOT NULL DEFAULT 1, applied REAL DEFAULT 0, settled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS stock_transfers(
  id INTEGER PRIMARY KEY AUTOINCREMENT, from_branch INTEGER NOT NULL, to_branch INTEGER NOT NULL,
  user_id INTEGER, note TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS transfer_items(
  id INTEGER PRIMARY KEY AUTOINCREMENT, transfer_id INTEGER NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL, name TEXT NOT NULL, qty REAL NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, username TEXT, branch_id INTEGER,
  action TEXT NOT NULL, details TEXT DEFAULT '', status INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
`);
addColumn('users', 'branch_id', 'INTEGER NOT NULL DEFAULT 1');
addColumn('products', 'plu', "TEXT DEFAULT ''");
addColumn('products', 'track_serial', 'INTEGER NOT NULL DEFAULT 0');
addColumn('products', 'base_unit', "TEXT NOT NULL DEFAULT 'قطعة'");
for (const t of ['sales', 'purchases', 'expenses', 'returns']) addColumn(t, 'branch_id', 'INTEGER NOT NULL DEFAULT 1');
addColumn('sales', 'client_uid', 'TEXT');
addColumn('sales', 'pay_currency', "TEXT DEFAULT ''");
addColumn('sales', 'pay_rate', 'REAL DEFAULT 1');
addColumn('sales', 'pay_foreign', 'REAL DEFAULT 0');
addColumn('sales', 'offline', 'INTEGER NOT NULL DEFAULT 0');
addColumn('sale_items', 'unit', "TEXT DEFAULT ''");
addColumn('sale_items', 'factor', 'REAL NOT NULL DEFAULT 1');
addColumn('purchase_items', 'unit', "TEXT DEFAULT ''");
addColumn('purchase_items', 'factor', 'REAL NOT NULL DEFAULT 1');
addColumn('debt_payments', 'currency', "TEXT DEFAULT ''");
addColumn('debt_payments', 'rate', 'REAL DEFAULT 1');
addColumn('debt_payments', 'foreign_amount', 'REAL DEFAULT 0');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_client_uid ON sales(client_uid) WHERE client_uid IS NOT NULL');
db.exec('CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at)');

// ---------- helpers ----------
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = n => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const wrap = fn => (req, res) => {
  try { fn(req, res); }
  catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'خطأ في الخادم' });
  }
};
function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}
function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [salt, h] = stored.split(':');
  return crypto.timingSafeEqual(crypto.scryptSync(pw, salt, 64), Buffer.from(h, 'hex'));
}

// ---------- seed ----------
if (!db.prepare('SELECT 1 FROM branches LIMIT 1').get())
  db.prepare("INSERT INTO branches(id,name) VALUES(1,'الفرع الرئيسي')").run();
if (!db.prepare('SELECT 1 FROM users LIMIT 1').get())
  db.prepare('INSERT INTO users(username,name,password_hash,role) VALUES(?,?,?,?)').run('admin', 'المدير', hashPassword('admin123'), 'admin');
{
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
  for (const [k, v] of Object.entries({
    store_name: 'شباك ERP', currency: '₪', low_stock_default: '5', expiry_days: '30', receipt_footer: 'شكراً لزيارتكم',
    phone_country_code: '970', scale_prefix: '20', scale_mode: 'weight', barcode_seq: '0',
  })) ins.run(k, v);
}
// one-time move of the old single-warehouse quantities into branch #1
if (!db.prepare("SELECT 1 FROM settings WHERE key='stock_migrated'").get()) {
  db.exec('INSERT OR IGNORE INTO stock(product_id,branch_id,qty) SELECT id,1,qty FROM products');
  db.prepare("INSERT INTO settings(key,value) VALUES('stock_migrated','1')").run();
}
// one-time rename requested by the owner: the old default store name becomes the program name
if (!db.prepare("SELECT 1 FROM settings WHERE key='rename_shubbak'").get()) {
  db.prepare("UPDATE settings SET value='شباك ERP' WHERE key='store_name' AND value='حلا السلطان'").run();
  db.prepare("INSERT INTO settings(key,value) VALUES('rename_shubbak','1')").run();
}
const getSettings = () => Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(r => [r.key, r.value]));

// ---------- permissions (4 levels) ----------
const ROLES = {
  admin: { label: 'مدير', perms: ['*'] },
  accountant: { label: 'محاسب', perms: ['dashboard', 'products.view', 'customers', 'debts', 'invoices', 'returns', 'purchases', 'suppliers', 'expenses', 'cheques', 'reports', 'serials'] },
  warehouse: { label: 'أمين مخزن', perms: ['dashboard', 'products.view', 'products.edit', 'purchases', 'suppliers', 'serials', 'transfers', 'labels'] },
  cashier: { label: 'كاشير', perms: ['dashboard', 'pos', 'products.view', 'customers', 'invoices', 'debts'] },
};
const can = (user, perm) => { const p = (ROLES[user.role] || { perms: [] }).perms; return p.includes('*') || p.includes(perm); };
const permsOf = user => (ROLES[user.role] || { perms: [] }).perms;
const need = (...perms) => (req, res, next) =>
  perms.some(p => can(req.user, p)) ? next() : res.status(403).json({ error: 'غير مصرح' });

// ---------- stock ----------
const getStock = (pid, bid) => db.prepare('SELECT qty FROM stock WHERE product_id=? AND branch_id=?').get(pid, bid)?.qty ?? 0;
const addStock = (pid, bid, delta) => db.prepare(
  'INSERT INTO stock(product_id,branch_id,qty) VALUES(?,?,?) ON CONFLICT(product_id,branch_id) DO UPDATE SET qty=ROUND(qty+excluded.qty,3)').run(pid, bid, r3(delta));
const setStock = (pid, bid, qty) => db.prepare(
  'INSERT INTO stock(product_id,branch_id,qty) VALUES(?,?,?) ON CONFLICT(product_id,branch_id) DO UPDATE SET qty=excluded.qty').run(pid, bid, r3(qty));
const serialLog = (serialId, event, refId, branchId, note = '') =>
  db.prepare('INSERT INTO serial_log(serial_id,event,ref_id,branch_id,note) VALUES(?,?,?,?,?)').run(serialId, event, refId ?? null, branchId ?? null, note);

// ---------- customer / supplier balances ----------
function customerDebts(id) {
  const rows = db.prepare(
    `SELECT c.id,c.name,c.phone,c.address,
       COALESCE((SELECT SUM(total-paid) FROM sales WHERE customer_id=c.id),0) AS owed,
       COALESCE((SELECT SUM(amount) FROM debt_payments WHERE customer_id=c.id),0)
       + COALESCE((SELECT SUM(r.debt_reduction) FROM returns r JOIN sales s ON s.id=r.sale_id WHERE s.customer_id=c.id),0) AS repaid
     FROM customers c ${id ? 'WHERE c.id=?' : ''} ORDER BY c.name`).all(...(id ? [id] : []));
  return rows.map(r => ({ ...r, debt: round2(r.owed - r.repaid) }));
}
function supplierBalances(id) {
  const rows = db.prepare(
    `SELECT s.id,s.name,s.phone,s.address,
       COALESCE((SELECT SUM(total-paid) FROM purchases WHERE supplier_id=s.id),0) AS owed,
       COALESCE((SELECT SUM(amount) FROM supplier_payments WHERE supplier_id=s.id),0) AS repaid
     FROM suppliers s ${id ? 'WHERE s.id=?' : ''} ORDER BY s.name`).all(...(id ? [id] : []));
  return rows.map(r => ({ ...r, balance: round2(r.owed - r.repaid) }));
}
// rate of a foreign currency against the store currency (1 unit of `code` = rate × base)
function currencyRate(code) {
  const c = db.prepare('SELECT rate FROM currencies WHERE code=?').get(code);
  if (!c) throw bad('عملة غير معروفة');
  return c.rate;
}
// which branch(es) a listing/report covers: 0 = all branches (only for managers/accountants), otherwise one branch id
function branchScope(req) {
  const q = req.query.branch;
  const wide = can(req.user, '*') || can(req.user, 'reports');
  if (q === 'all') return wide ? 0 : req.branchId;
  const n = Number(q);
  return n && wide ? n : req.branchId;
}
const todayStr = () => new Date().toLocaleDateString('sv');

module.exports = {
  db, DB_FILE, round2, r3, bad, wrap, tx, hashPassword, checkPassword, getSettings,
  ROLES, can, permsOf, need, getStock, addStock, setStock, serialLog, customerDebts, supplierBalances, currencyRate, todayStr, branchScope,
};
