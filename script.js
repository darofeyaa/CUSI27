require('dotenv').config();
const crypto = require('node:crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const nodemailer = require('nodemailer');
const { DatabaseSync } = require('node:sqlite');
const { OAuth2Client } = require('google-auth-library');

const { GOOGLE_CLIENT_ID, JWT_SECRET, ADMIN_EMAIL, PORT = 3000 } = process.env;
if (!JWT_SECRET || JWT_SECRET.length < 32) console.warn('[!] JWT_SECRET je prázdný nebo příliš krátký – nastavte náhodný řetězec (min. 32 znaků).');
const IS_PROD = process.env.NODE_ENV === 'production';
const LOCK_MS = 48 * 36e5;
const OTP_TTL_MS = 10 * 60e3;        // platnost kódu
const OTP_RESEND_MS = 60e3;          // timeout mezi odesláními
const OTP_MAX_ATTEMPTS = 5;          // špatných pokusů na jeden kód
const BCRYPT_ROUNDS = 12;
const db = new DatabaseSync(process.env.DB_FILE || 'smartschool.db');
const google = new OAuth2Client(GOOGLE_CLIENT_ID);
const app = express();
app.set('trust proxy', 1);
/* Stripe webhook potřebuje surové tělo požadavku (kontrola podpisu), proto je před express.json() */
app.post('/api/webhooks/stripe', express.raw({ type: 'application/json' }), (req, res) => {
  const st = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!st || !secret) return res.status(503).send('Stripe webhook není nastaven (STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET).');
  let event;
  try { event = st.webhooks.constructEvent(req.body, req.headers['stripe-signature'], secret); }
  catch (e) { return res.status(400).send(`Webhook Error: ${e.message}`); }
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = event.data.object;
    if (session.payment_status === 'paid') settleStripeSession(session);
  }
  res.json({ received: true });
});
app.use(express.json({ limit: '50kb' }), cookieParser());
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

/* Statika: NIKDY neservírovat databázi, zdrojáky serveru ani konfiguraci.
   (Doporučení: přesunout frontend do složky public/ a servírovat jen ji.) */
const STATIC_EXT = /\.(html|css|js|map|png|jpe?g|webp|svg|gif|ico|woff2?|txt)$/i;
const SERVER_ONLY = /^\/(script|server)\.js$/i;
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  if (req.path !== '/' && (!STATIC_EXT.test(req.path) || SERVER_ONLY.test(req.path) || req.path.includes('/node_modules/')))
    return res.status(404).end();
  next();
});
/* no-cache: prohlížeč musí při každém načtení ověřit, zda se JS/CSS změnilo (jinak může běžet zastaralý cabinet.js) */
app.use(express.static(__dirname, { dotfiles: 'ignore', index: 'index.html', setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));

db.exec(`
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS roles (id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL);
INSERT OR IGNORE INTO roles VALUES (1,'student','Žák'),(2,'teacher','Učitel'),(3,'admin','Administrátor');

CREATE TABLE IF NOT EXISTS cities (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL);
INSERT OR IGNORE INTO cities (slug, name) VALUES ('praha','Praha'),('brno','Brno'),('ostrava','Ostrava'),('plzen','Plzeň'),('olomouc','Olomouc'),('ceske-budejovice','České Budějovice');

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  google_sub TEXT UNIQUE,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  password_hash TEXT,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  full_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  role_id INTEGER NOT NULL DEFAULT 1 REFERENCES roles(id),
  email_verified INTEGER NOT NULL DEFAULT 0,
  phone_verified INTEGER NOT NULL DEFAULT 0,
  profile_completed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (google_sub IS NOT NULL OR email IS NOT NULL OR phone IS NOT NULL));

CREATE TABLE IF NOT EXISTS children_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  child_name TEXT NOT NULL DEFAULT '',
  date_of_birth TEXT CHECK (date_of_birth IS NULL OR date_of_birth GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  city_id INTEGER REFERENCES cities(id),
  format TEXT CHECK (format IS NULL OR format IN ('online','onsite')));

CREATE TABLE IF NOT EXISTS subjects (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
  category TEXT, formats TEXT NOT NULL DEFAULT 'both' CHECK (formats IN ('group','solo','both')));
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL, title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('group','solo')), format TEXT NOT NULL CHECK (format IN ('online','onsite')),
  city_id INTEGER REFERENCES cities(id),
  age_min INTEGER NOT NULL, age_max INTEGER NOT NULL, capacity INTEGER NOT NULL DEFAULT 10, price INTEGER NOT NULL,
  grade_min INTEGER, grade_max INTEGER,
  CHECK (format = 'online' OR city_id IS NOT NULL));
CREATE TABLE IF NOT EXISTS group_students (
  group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (group_id, user_id));
CREATE TABLE IF NOT EXISTS schedule (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, room TEXT, online_url TEXT, changed_by INTEGER REFERENCES users(id));
CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE, title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pdf','link','video','homework')), url TEXT NOT NULL,
  uploaded_by INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, sender_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000), created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE IF NOT EXISTS attendance (
  schedule_id INTEGER REFERENCES schedule(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('present','absent','excused')),
  PRIMARY KEY (schedule_id, user_id));

-- Rozpracovaná registrace: účet vznikne až po ověření OTP kódu
CREATE TABLE IF NOT EXISTS pending_registrations (
  channel TEXT NOT NULL CHECK (channel IN ('email','phone')),
  identifier TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  last_sent_at INTEGER NOT NULL,
  PRIMARY KEY (channel, identifier));
`);

/* ---------- Migrace starších DB (idempotentní) ---------- */
const columns = (t) => db.prepare(`PRAGMA table_info(${t})`).all();
const hasCol = (t, c) => columns(t).some((x) => x.name === c);

// users: google_sub/email dřív NOT NULL -> přestavba tabulky
if (columns('users').find((c) => c.name === 'google_sub')?.notnull === 1 || !hasCol('users', 'phone')) {
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  try {
    db.exec(`
    CREATE TABLE users_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT, google_sub TEXT UNIQUE, email TEXT UNIQUE, phone TEXT UNIQUE, password_hash TEXT,
      first_name TEXT NOT NULL DEFAULT '', last_name TEXT NOT NULL DEFAULT '', full_name TEXT NOT NULL DEFAULT '', avatar_url TEXT,
      role_id INTEGER NOT NULL DEFAULT 1 REFERENCES roles(id),
      email_verified INTEGER NOT NULL DEFAULT 0, phone_verified INTEGER NOT NULL DEFAULT 0, profile_completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK (google_sub IS NOT NULL OR email IS NOT NULL OR phone IS NOT NULL));
    INSERT INTO users_new (id, google_sub, email, full_name, first_name, last_name, avatar_url, role_id, email_verified, profile_completed, created_at)
      SELECT id, google_sub, email, full_name,
             CASE WHEN instr(full_name,' ')>0 THEN substr(full_name,1,instr(full_name,' ')-1) ELSE full_name END,
             CASE WHEN instr(full_name,' ')>0 THEN substr(full_name,instr(full_name,' ')+1) ELSE '' END,
             avatar_url, role_id, 1, CASE WHEN role_id <> 1 THEN 1 ELSE 0 END, created_at FROM users;
    DROP TABLE users;
    ALTER TABLE users_new RENAME TO users;`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  db.exec('PRAGMA foreign_keys = ON');
}

// children_profiles: age -> date_of_birth + city_id (věk se počítá dynamicky)
if (!hasCol('children_profiles', 'date_of_birth')) {
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  try {
    db.exec(`
    CREATE TABLE cp_new (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, child_name TEXT NOT NULL DEFAULT '',
      date_of_birth TEXT CHECK (date_of_birth IS NULL OR date_of_birth GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      city_id INTEGER REFERENCES cities(id), format TEXT CHECK (format IS NULL OR format IN ('online','onsite')));
    INSERT INTO cp_new (user_id, child_name, format) SELECT user_id, child_name, format FROM children_profiles;
    DROP TABLE children_profiles;
    ALTER TABLE cp_new RENAME TO children_profiles;`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  db.exec('PRAGMA foreign_keys = ON');
}

// groups: city_id (pro prezenční kurzy povinné)
if (!hasCol('groups', 'city_id')) {
  db.exec('ALTER TABLE groups ADD COLUMN city_id INTEGER REFERENCES cities(id)');
  db.exec(`UPDATE groups SET city_id = (SELECT id FROM cities WHERE slug = 'praha') WHERE format = 'onsite' AND city_id IS NULL`);
}
// subjects: kategorie a povolené formáty; groups: ročník školy (jen pro Školní předměty)
if (!hasCol('subjects', 'category')) db.exec('ALTER TABLE subjects ADD COLUMN category TEXT');
if (!hasCol('subjects', 'formats')) db.exec("ALTER TABLE subjects ADD COLUMN formats TEXT NOT NULL DEFAULT 'both' CHECK (formats IN ('group','solo','both'))");
if (!hasCol('users', 'experience_years')) db.exec('ALTER TABLE users ADD COLUMN experience_years INTEGER');   // praxe lektora ve výuce (roky)
if (!hasCol('subjects', 'opens_on')) db.exec('ALTER TABLE subjects ADD COLUMN opens_on TEXT');   // plánovaný start kurzu (RRRR-MM-DD)
db.exec(`CREATE TABLE IF NOT EXISTS course_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  email TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (subject_id, email));`);
if (!hasCol('groups', 'grade_min')) db.exec('ALTER TABLE groups ADD COLUMN grade_min INTEGER');
if (!hasCol('groups', 'grade_max')) db.exec('ALTER TABLE groups ADD COLUMN grade_max INTEGER');
if (!hasCol('schedule', 'is_extra')) db.exec('ALTER TABLE schedule ADD COLUMN is_extra INTEGER NOT NULL DEFAULT 0');   // mimořádná lekce přidaná učitelem

/* Základní nabídka oborů (musí odpovídat CATALOG v site.js). Seed proběhne jen jednou (PRAGMA user_version),
   takže smazaný obor se po restartu nevrací. formats: group = jen skupinové, solo = jen individuální, both = obojí. */
const CATEGORIES = ['sport', 'subjects', 'languages', 'music', 'creative', 'coding', 'other'];
const SEED_SUBJECTS = [
  ['sport', 'fotbal', 'Fotbal', 'group'], ['sport', 'basketbal', 'Basketbal', 'group'], ['sport', 'volejbal', 'Volejbal', 'group'],
  ['sport', 'stolni-tenis', 'Stolní tenis', 'both'], ['sport', 'plavani', 'Plavání', 'both'], ['sport', 'tanec', 'Tanec', 'both'],
  ['subjects', 'matematika', 'Matematika', 'both'], ['subjects', 'fyzika', 'Fyzika', 'both'], ['subjects', 'chemie', 'Chemie', 'both'],
  ['subjects', 'biologie', 'Biologie', 'both'], ['subjects', 'cesky-jazyk', 'Český jazyk', 'both'], ['subjects', 'literatura', 'Literatura', 'both'],
  ['subjects', 'dejepis', 'Dějepis', 'both'], ['subjects', 'obcanska-vychova', 'Občanská výchova', 'both'], ['subjects', 'zemepis', 'Zeměpis', 'both'],
  ['subjects', 'informatika', 'Informatika', 'both'],
  ['languages', 'anglictina', 'Angličtina', 'both'], ['languages', 'nemcina', 'Němčina', 'both'], ['languages', 'francouzstina', 'Francouzština', 'both'],
  ['languages', 'spanelstina', 'Španělština', 'both'], ['languages', 'italstina', 'Italština', 'both'], ['languages', 'cinstina', 'Čínština', 'both'],
  ['languages', 'japonstina', 'Japonština', 'both'], ['languages', 'korejstina', 'Korejština', 'both'], ['languages', 'arabstina', 'Arabština', 'solo'],
  ['music', 'zpev', 'Zpěv', 'both'], ['music', 'klavir', 'Klavír', 'solo'], ['music', 'kytara', 'Kytara', 'both'],
  ['music', 'housle', 'Housle', 'solo'], ['music', 'bici', 'Bicí', 'both'], ['music', 'hudebni-nauka', 'Hudební nauka', 'both'],
  ['creative', 'kresleni', 'Kreslení', 'both'], ['creative', 'modelovani', 'Modelování', 'both'], ['creative', 'divadlo', 'Divadlo', 'both'],
  ['creative', 'rucni-prace', 'Ruční práce', 'both'], ['creative', 'fotografovani', 'Fotografování', 'both'],
  ['coding', 'python', 'Python', 'both'], ['coding', 'scratch', 'Scratch', 'both'], ['coding', 'tvorba-her', 'Tvorba her', 'both'],
  ['coding', 'webove-stranky', 'Webové stránky', 'both'], ['coding', 'robotika', 'Robotika', 'both'],
  ['other', 'sachy', 'Šachy', 'both'], ['other', 'logika', 'Logika', 'both'], ['other', 'recnictvi', 'Řečnictví', 'both']
];
if (db.prepare('PRAGMA user_version').get().user_version < 2) {
  const ins = db.prepare(`INSERT INTO subjects (slug, title, category, formats) VALUES (?,?,?,?)
    ON CONFLICT (slug) DO UPDATE SET formats = CASE WHEN category IS NULL THEN excluded.formats ELSE formats END,
                                     category = COALESCE(category, excluded.category)`);
  db.exec('BEGIN');
  try { for (const [cat, slug, title, fm] of SEED_SUBJECTS) ins.run(slug, title, cat, fm); db.exec('PRAGMA user_version = 2'); db.exec('COMMIT'); }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}
db.exec('CREATE INDEX IF NOT EXISTS idx_groups_filter ON groups (format, city_id, age_min, age_max)');
/* Výkon: katalog i „Moje kurzy“ počítají pro každou skupinu korelované poddotazy (lekce, místa, docházka) –
   bez těchto indexů končí každý z nich plným průchodem tabulkou. */
db.exec(`
CREATE INDEX IF NOT EXISTS idx_schedule_group ON schedule (group_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_schedule_start ON schedule (starts_at);
CREATE INDEX IF NOT EXISTS idx_attendance_user ON attendance (user_id);
CREATE INDEX IF NOT EXISTS idx_materials_group ON materials (group_id);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages (group_id, student_id, created_at);
CREATE INDEX IF NOT EXISTS idx_gs_user ON group_students (user_id);
CREATE INDEX IF NOT EXISTS idx_groups_teacher ON groups (teacher_id);
CREATE INDEX IF NOT EXISTS idx_groups_subject ON groups (subject_id);
`);

/* ---------- Migrace v6: role „Žák“, notifikace, platby, přečtení zpráv, sport jen prezenčně ---------- */
db.exec("UPDATE roles SET name = 'Žák' WHERE id = 1");
if (!hasCol('messages', 'read_at')) {
  db.exec('ALTER TABLE messages ADD COLUMN read_at TEXT');
  db.exec('UPDATE messages SET read_at = created_at WHERE read_at IS NULL');   // staré zprávy se nepočítají jako nové
}
db.exec(`
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('schedule','material','announcement','enrollment','cancellation','payment','system')),
  title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', link TEXT,
  is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications (user_id, is_read, created_at);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL, title TEXT NOT NULL,
  period TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount >= 0),
  status TEXT NOT NULL DEFAULT 'due' CHECK (status IN ('due','pending','paid')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), paid_at TEXT, method TEXT, stripe_session TEXT, vs TEXT, submitted_at TEXT,
  UNIQUE (user_id, group_id, period));
CREATE INDEX IF NOT EXISTS idx_pay_user ON payments (user_id, status, period);
`);

/* payments: nový stav „pending“ (převod čeká na ověření) + sloupce pro Stripe a převod – přestavba tabulky starší DB */
if (!/'pending'/.test(db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payments'").get().sql)) {
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  try {
    db.exec(`
    CREATE TABLE payments_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL, title TEXT NOT NULL,
      period TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount >= 0),
      status TEXT NOT NULL DEFAULT 'due' CHECK (status IN ('due','pending','paid')),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), paid_at TEXT, method TEXT,
      stripe_session TEXT, vs TEXT, submitted_at TEXT,
      UNIQUE (user_id, group_id, period));
    INSERT INTO payments_new (id, user_id, group_id, title, period, amount, status, created_at, paid_at, method)
      SELECT id, user_id, group_id, title, period, amount, status, created_at, paid_at, method FROM payments;
    DROP TABLE payments;
    ALTER TABLE payments_new RENAME TO payments;
    CREATE INDEX IF NOT EXISTS idx_pay_user ON payments (user_id, status, period);`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  db.exec('PRAGMA foreign_keys = ON');
}

/* Sport (kategorie 'sport') se vyučuje jen prezenčně: úklid starých dat + pojistka přímo v databázi */
db.exec(`
UPDATE groups SET format = 'onsite', city_id = COALESCE(city_id, (SELECT id FROM cities WHERE slug = 'praha'))
 WHERE format = 'online' AND subject_id IN (SELECT id FROM subjects WHERE category = 'sport')
   AND id IN (SELECT group_id FROM group_students);
DELETE FROM groups WHERE format = 'online' AND subject_id IN (SELECT id FROM subjects WHERE category = 'sport');
CREATE TRIGGER IF NOT EXISTS trg_sport_onsite_ins BEFORE INSERT ON groups
  WHEN NEW.format = 'online' AND (SELECT category FROM subjects WHERE id = NEW.subject_id) = 'sport'
  BEGIN SELECT RAISE(ABORT, 'Sport lze vyučovat pouze prezenčně.'); END;
CREATE TRIGGER IF NOT EXISTS trg_sport_onsite_upd BEFORE UPDATE OF format, subject_id ON groups
  WHEN NEW.format = 'online' AND (SELECT category FROM subjects WHERE id = NEW.subject_id) = 'sport'
  BEGIN SELECT RAISE(ABORT, 'Sport lze vyučovat pouze prezenčně.'); END;
`);

const all = (sql, ...p) => db.prepare(sql).all(...p);
const one = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);

// Aktuální čas ve stejném formátu, v jakém se ukládají lekce (ISO 8601, UTC) – pro bezpečné porovnání textů
const NOW_ISO = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;

// Plánované kurzy („Zatím není otevřeno“): Robotika a Japonština se otevírají 20. 11. 2026 (jednorázově)
if (db.prepare('PRAGMA user_version').get().user_version < 3) {
  db.exec(`UPDATE subjects SET opens_on = '2026-11-20' WHERE slug IN ('robotika', 'japonstina') AND opens_on IS NULL`);
  db.exec('PRAGMA user_version = 3');
}

const ROLE = { 1: 'student', 2: 'teacher', 3: 'admin' };
/* ---------- Centrální log notifikací ---------- */
const csFmt = new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Prague', weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const csDate = (iso) => csFmt.format(new Date(iso));
const notify = (userId, type, title, body = '', link = null) => {
  if (!userId) return 0;
  run('INSERT INTO notifications (user_id, type, title, body, link) VALUES (?,?,?,?,?)', userId, type, title, String(body).slice(0, 400), link);
  return 1;
};
const studentsOf = (groupId) => all('SELECT user_id FROM group_students WHERE group_id = ?', groupId).map((r) => r.user_id);
const notifyStudents = (groupId, type, title, body, link, exceptId = null) =>
  studentsOf(groupId).filter((id) => id !== exceptId).reduce((n, id) => n + notify(id, type, title, body, link), 0);
const periodNow = () => new Date().toISOString().slice(0, 7);

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const fail = (res, code, msg) => res.status(code).json({ error: msg });

const auth = (...roles) => (req, res, next) => {
  try {
    req.user = jwt.verify(req.cookies.token, JWT_SECRET);
  } catch { return fail(res, 401, 'Přihlaste se prosím.'); }
  if (roles.length && !roles.includes(req.user.role)) return fail(res, 403, 'Nemáte oprávnění.');
  next();
};

/* Brána: žák/rodič bez vyplněné anketky nemá přístup k datům kabinetu (kontrola vždy v DB, ne v JWT). */
const needProfile = (req, res, next) => {
  if (req.user.role !== 'student') return next();
  const u = one('SELECT profile_completed FROM users WHERE id = ?', req.user.id);
  if (!u) return fail(res, 401, 'Přihlaste se prosím.');
  if (!u.profile_completed) return res.status(403).json({ error: 'Nejprve vyplňte anketu.', code: 'PROFILE_REQUIRED' });
  next();
};

// Po změně role: učitel/admin anketu nevyplňují, žák ji má hotovou jen s datem narození a městem
const syncCompleted = (userId, roleId) =>
  run(`UPDATE users SET profile_completed = CASE WHEN ?1 <> 1 THEN 1 ELSE
         COALESCE((SELECT date_of_birth IS NOT NULL AND city_id IS NOT NULL AND format IS NOT NULL
                     FROM children_profiles WHERE user_id = ?2), 0) END WHERE id = ?2`, roleId, userId);

const setSession = (res, id, role) => {
  const token = jwt.sign({ id, role }, JWT_SECRET, { expiresIn: '7d' });
  res.cookie('token', token, { httpOnly: true, sameSite: 'lax', secure: IS_PROD, maxAge: 6048e5 });
};

/* ---------- Věk a data ---------- */
const isoDate = (d) => d.toISOString().slice(0, 10);
const validDob = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && isoDate(d) === s;
};
// Věk k danému dni (výchozí: dnes), počítá se při každém požadavku
const ageFrom = (dob, now = new Date()) => {
  if (!validDob(dob)) return null;
  const [y, m, d] = dob.split('-').map(Number);
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d)) age--;
  return age;
};
const AGE_MIN = 4, AGE_MAX = 17;

const isHttp = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
const ownsGroup = (user, gid) =>
  user.role === 'admin' || !!one('SELECT 1 FROM groups WHERE id = ? AND teacher_id = ?', gid, user.id);
const STATUSES = ['present', 'absent', 'excused'];
const NO_ACCESS = 'Nemáte oprávnění.';

/* ---------- DEV: testovací role + demo data (jen mimo produkci) ----------
   Přepínač TEST ROLE přihlásí testovací účet dané role (role skutečných uživatelů nemění):
     Žák           -> Petr Svoboda   (skupina Matematika 1.A)
     Učitel        -> Jan Novák      (vede Matematiku 1.A, 3 žáci)
     Administrátor -> Test Admin
   Účty se vytvoří při startu serveru (idempotentně); ID přidělí databáze (AUTOINCREMENT). */
const DEV_SWITCH = !IS_PROD || process.env.ENABLE_DEV_ROLE_SWITCH === '1';
const TEST_DOMAIN = '@test.smartschool.local';
const TEST_EMAIL = { student: 'petr.svoboda' + TEST_DOMAIN, teacher: 'jan.novak' + TEST_DOMAIN, admin: 'admin' + TEST_DOMAIN };

const dayAt = (offsetDays, hourUtc, minute = 0) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  d.setUTCHours(hourUtc, minute, 0, 0);
  return d.toISOString();
};
const dobForAge = (age, extraDays = 100) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - age);
  d.setUTCDate(d.getUTCDate() - extraDays);
  return isoDate(d);
};

/* ---------- Demo katalog pro všechna města ----------
   Pro každý otevřený obor vznikne skupina / individuální výuka online i v každém městě
   (Praha, Brno, Ostrava, Plzeň, Olomouc). Robotika a Japonština zůstávají „Zatím není otevřeno“.
   Spouští se jednorázově (PRAGMA user_version < 4) a jen v dev režimu; existující skupiny se nepřepisují. */
// slug: [věk od, věk do, cena skupiny, cena 1-na-1]  (null = tento formát obor nenabízí)
const CATALOG_SEED = {
  fotbal: [6, 14, 890, null], basketbal: [8, 16, 950, null], volejbal: [10, 17, 890, null],
  'stolni-tenis': [7, 15, 790, 1290], plavani: [4, 14, 890, 1490], tanec: [5, 15, 850, 1390],
  matematika: [8, 17, 790, 1290], fyzika: [12, 17, 790, 1290], chemie: [12, 17, 790, 1290], biologie: [11, 17, 750, 1250],
  'cesky-jazyk': [7, 15, 690, 1190], literatura: [10, 17, 690, null], dejepis: [10, 17, 690, 1190],
  'obcanska-vychova': [12, 17, 650, null], zemepis: [9, 15, 650, 1150], informatika: [9, 17, 890, 1390],
  anglictina: [5, 17, 890, 1390], nemcina: [8, 17, 890, 1390], francouzstina: [10, 17, 950, 1450],
  spanelstina: [10, 17, 950, 1450], italstina: [12, 17, 950, 1450], cinstina: [9, 17, 1050, 1590],
  korejstina: [11, 17, 1050, 1590], arabstina: [13, 17, null, 1590],
  zpev: [6, 17, 790, 1290], klavir: [5, 17, null, 1390], kytara: [7, 17, 890, 1290], housle: [5, 14, null, 1390],
  bici: [8, 17, null, 1390], 'hudebni-nauka': [6, 12, 590, null],
  kresleni: [5, 14, 750, null], modelovani: [5, 12, 790, null], divadlo: [7, 16, 850, null],
  'rucni-prace': [6, 14, 690, null], fotografovani: [11, 17, 890, 1390],
  python: [11, 17, 990, 1590], scratch: [6, 11, 890, null], 'tvorba-her': [10, 17, 990, 1590], 'webove-stranky': [12, 17, 990, 1590],
  sachy: [6, 17, 590, 1190], logika: [7, 13, 690, null], recnictvi: [12, 17, 790, 1290]
};
// Demo lektoři podle kategorie (jméno, praxe ve výuce v letech)
const DEMO_TEACHERS = {
  sport: ['Martin', 'Dvořák', 12], subjects: ['Eva', 'Procházková', 15], languages: ['Kateřina', 'Veselá', 9],
  music: ['Tomáš', 'Beneš', 14], creative: ['Lenka', 'Marešová', 11], coding: ['Ondřej', 'Kučera', 8], other: ['Pavel', 'Jelínek', 10]
};
const GROUP_CAPS = [10, 8, 12, 6, 3, 2, 9, 5, 4, 7, 3];
const SOLO_CAPS = [3, 2, 4, 1, 5, 2, 3];

const seedCatalog = () => {
  if (db.prepare('PRAGMA user_version').get().user_version >= 4) return;
  db.exec('BEGIN');
  try {
    const teacherBy = {};
    for (const [cat, [first, last, years]] of Object.entries(DEMO_TEACHERS)) {
      const fold = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const email = `${fold(first)}.${fold(last)}${TEST_DOMAIN}`;
      let u = one('SELECT id FROM users WHERE email = ?', email);
      if (!u) {
        run(`INSERT INTO users (email, first_name, last_name, full_name, role_id, email_verified, profile_completed, experience_years)
             VALUES (?,?,?,?,2,1,1,?)`, email, first, last, `${first} ${last}`, years);
        u = one('SELECT id FROM users WHERE email = ?', email);
      }
      teacherBy[cat] = u.id;
    }
    run('UPDATE users SET experience_years = 7 WHERE email = ? AND experience_years IS NULL', TEST_EMAIL.teacher);

    const cities = all('SELECT id, slug, name FROM cities ORDER BY id');
    const subjects = all('SELECT id, slug, title, category FROM subjects ORDER BY id');
    let n = 0;
    subjects.forEach((s, si) => {
      const seed = CATALOG_SEED[s.slug];
      if (!seed) return;                                   // plánované kurzy: bez skupin
      const [amin, amax, gp, sp] = seed;
      const teacher = teacherBy[s.category] ?? teacherBy.other;
      const places = [{ format: 'online', city: null, label: 'online', name: 'Online' }, ...cities.map((c) => ({ format: 'onsite', city: c.id, label: c.slug, name: c.name }))];
      for (const [kind, price] of [['group', gp], ['solo', sp]]) {
        if (price == null) continue;
        places.forEach((p, pi) => {
          if (s.category === 'sport' && p.format === 'online') return;                 // sport jen prezenčně
          if (one('SELECT 1 FROM groups WHERE subject_id = ? AND kind = ? AND format = ? AND city_id IS ?', s.id, kind, p.format, p.city)) return;
          const h = si * 7 + pi * 3 + (kind === 'solo' ? 5 : 0);
          const cap = kind === 'group' ? GROUP_CAPS[h % GROUP_CAPS.length] : SOLO_CAPS[h % SOLO_CAPS.length];
          const cityName = p.name;
          const school = s.category === 'subjects';
          const gmin = school ? Math.min(13, Math.max(1, amin - 5)) : null;
          const gmax = school ? Math.min(13, Math.max(1, amax - 5)) : null;
          const title = `${s.title} – ${kind === 'solo' ? '1-na-1' : 'skupina'} (${cityName})`;
          run(`INSERT INTO groups (subject_id, teacher_id, title, kind, format, city_id, age_min, age_max, capacity, price, grade_min, grade_max)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, s.id, teacher, title, kind, p.format, p.city, amin, amax, cap, price, gmin, gmax);
          n++;
        });
      }
    });
    // starší demo skupiny bez lektora dostanou lektora své kategorie
    for (const s of subjects) run('UPDATE groups SET teacher_id = ? WHERE subject_id = ? AND teacher_id IS NULL', teacherBy[s.category] ?? teacherBy.other, s.id);

    // Stolní tenis (skupina, Praha) je plný – ukázka stavu „Obsazeno“
    const tt = one(`SELECT g.id FROM groups g JOIN subjects s ON s.id = g.subject_id JOIN cities c ON c.id = g.city_id
                     WHERE s.slug = 'stolni-tenis' AND g.kind = 'group' AND c.slug = 'praha' ORDER BY g.id LIMIT 1`);
    const anna = one('SELECT id FROM users WHERE email = ?', 'anna.dvorakova' + TEST_DOMAIN);
    if (tt && anna) {
      run('INSERT OR IGNORE INTO group_students (group_id, user_id) VALUES (?,?)', tt.id, anna.id);
      run('UPDATE groups SET capacity = 1 WHERE id = ?', tt.id);
    }
    db.exec('PRAGMA user_version = 4');
    db.exec('COMMIT');
    console.log(`[DEV] Demo katalog: přidáno ${n} skupin pro online a všechna města.`);
  } catch (e) { db.exec('ROLLBACK'); throw e; }
};

/* Demo kurzy Petra Svobody pro podzáložky „Moje kurzy“: 1 probíhající online (budoucí lekce se Zoom odkazem)
   + 1 dokončený z minulosti (docházka 83 %, materiály). Matematika 1.A je jeho další probíhající kurz (učebna 12). */
const seedStudentCourses = () => {
  if (db.prepare('PRAGMA user_version').get().user_version >= 5) return;
  const petr = one('SELECT id FROM users WHERE email = ?', TEST_EMAIL.student);
  if (!petr) return;
  db.exec('BEGIN');
  try {
    const subj = (slug) => one('SELECT id FROM subjects WHERE slug = ?', slug).id;
    const teacher = (email) => one('SELECT id FROM users WHERE email = ?', email)?.id ?? null;
    const praha = one("SELECT id FROM cities WHERE slug = 'praha'").id;
    const tPython = teacher('ondrej.kucera' + TEST_DOMAIN);
    const tEnglish = teacher('katerina.vesela' + TEST_DOMAIN);
    const addGroup = (slug, teacherId, title, format, cityId, amin, amax, cap, price) => Number(run(
      `INSERT INTO groups (subject_id, teacher_id, title, kind, format, city_id, age_min, age_max, capacity, price)
       VALUES (?,?,?,'group',?,?,?,?,?,?)`, subj(slug), teacherId, title, format, cityId, amin, amax, cap, price).lastInsertRowid);
    const lesson = (gid, d, h, room, url, by) => Number(run(
      'INSERT INTO schedule (group_id, starts_at, ends_at, room, online_url, changed_by) VALUES (?,?,?,?,?,?)',
      gid, dayAt(d, h), dayAt(d, h + 1), room, url, by).lastInsertRowid);
    const mark = (sc, st) => run('INSERT INTO attendance (schedule_id, user_id, status) VALUES (?,?,?)', sc, petr.id, st);

    // probíhající: online, nejbližší lekce za 2 dny
    const py = addGroup('python', tPython, 'Python pro začátečníky (Petrova skupina, online)', 'online', null, 10, 14, 8, 990);
    run('INSERT INTO group_students (group_id, user_id) VALUES (?,?)', py, petr.id);
    const zoom = 'https://zoom.us/j/1234567890';
    mark(lesson(py, -5, 15, null, zoom, tPython), 'present');
    for (const d of [2, 9, 16, 23]) lesson(py, d, 15, null, zoom, tPython);
    run('INSERT INTO materials (subject_id, group_id, title, kind, url, uploaded_by) VALUES (?,?,?,?,?,?)',
      subj('python'), py, 'Úvod do Pythonu – slajdy', 'pdf', 'https://example.com/materialy/python-uvod.pdf', tPython);

    // dokončený: 6 lekcí v minulosti, 5× přítomen, 1× omluven
    const en = addGroup('anglictina', tEnglish, 'Angličtina A1 – podzimní blok (Praha)', 'onsite', praha, 9, 13, 8, 890);
    run('INSERT INTO group_students (group_id, user_id) VALUES (?,?)', en, petr.id);
    [-77, -70, -63, -56, -49, -42].forEach((d, i) => mark(lesson(en, d, 14, '3', null, tEnglish), i === 3 ? 'excused' : 'present'));
    run('INSERT INTO materials (subject_id, group_id, title, kind, url, uploaded_by) VALUES (?,?,?,?,?,?)',
      subj('anglictina'), en, 'Slovní zásoba A1 – souhrn', 'pdf', 'https://example.com/materialy/anglictina-a1.pdf', tEnglish);
    run('INSERT INTO materials (subject_id, group_id, title, kind, url, uploaded_by) VALUES (?,?,?,?,?,?)',
      subj('anglictina'), en, 'Poslechová cvičení', 'link', 'https://example.com/materialy/anglictina-poslech', tEnglish);

    db.exec('PRAGMA user_version = 5');
    db.exec('COMMIT');
    console.log('[DEV] Petr Svoboda: přidán probíhající kurz Python (online) a dokončený kurz Angličtina A1.');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
};

/* Demo data pro notifikace, nepřečtené zprávy a platby (TEST ROLE: Petr Svoboda / Jan Novák) */
const seedExtras = () => {
  if (db.prepare('PRAGMA user_version').get().user_version >= 6) return;
  const petr = one('SELECT id FROM users WHERE email = ?', TEST_EMAIL.student);
  const jan = one('SELECT id FROM users WHERE email = ?', TEST_EMAIL.teacher);
  if (!petr || !jan) return;
  db.exec('BEGIN');
  try {
    const monthIso = (shift, day) => {
      const d = new Date();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + shift);
      return { period: d.toISOString().slice(0, 7), paidAt: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day, 9, 30)).toISOString() };
    };
    const en = one("SELECT id, price FROM groups WHERE title = 'Angličtina A1 – podzimní blok (Praha)'");
    if (en) for (const shift of [-2, -1]) {
      const m = monthIso(shift, 5);
      run("INSERT OR IGNORE INTO payments (user_id, group_id, title, period, amount, status, created_at, paid_at, method) VALUES (?,?,?,?,?,'paid',?,?,'test')",
        petr.id, en.id, 'Angličtina A1 – podzimní blok (Praha)', m.period, en.price, m.paidAt, m.paidAt);
    }
    const math = one("SELECT id FROM groups WHERE title = 'Matematika 1.A'");
    const anna = one("SELECT id FROM users WHERE email LIKE 'anna.dvorakova%'");
    if (math) {
      run('INSERT INTO messages (group_id, student_id, sender_id, body) VALUES (?,?,?,?)', math.id, petr.id, jan.id, 'Dobrý den, nezapomeňte prosím na domácí úkol č. 3. Odevzdání je na další lekci.');
      if (anna) run('INSERT INTO messages (group_id, student_id, sender_id, body) VALUES (?,?,?,?)', math.id, anna.id, anna.id, 'Dobrý den, v pátek se bohužel nemůžu zúčastnit, omlouvám se.');
    }
    notify(petr.id, 'schedule', 'Rozvrh byl změněn', `Matematika – Matematika 1.A: původně ${csDate(dayAt(2, 14))} → nově ${csDate(dayAt(3, 14))}.`, '#/ucet/schedule');
    notify(petr.id, 'material', 'Nový studijní materiál', 'Domácí úkol č. 3 – Matematika 1.A', '#/ucet/materials');
    notify(petr.id, 'announcement', 'Oznámení – Matematika 1.A', 'V příštím týdnu píšeme krátký test ze zlomků.', '#/ucet/chat');
    notify(jan.id, 'enrollment', 'Nový žák ve skupině', 'Tomáš Král se přihlásil(a) do skupiny „Matematika 1.A“.', '#/ucet/groups');
    notify(jan.id, 'cancellation', 'Žák se odhlásil ze skupiny', 'Jakub Horák se odhlásil(a) ze skupiny „Matematika 1.A“.', '#/ucet/groups');
    db.exec('PRAGMA user_version = 6');
    db.exec('COMMIT');
    console.log('[DEV] Demo notifikace, nepřečtené zprávy a historie plateb vytvořeny.');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
};

/* Demo skupiny pro nově přidané město (jednorázově, PRAGMA user_version 7) */
const seedNewCity = (slug) => {
  if (db.prepare('PRAGMA user_version').get().user_version >= 7) return;
  const city = one('SELECT id, name FROM cities WHERE slug = ?', slug);
  if (!city) return;
  db.exec('BEGIN');
  try {
    let n = 0;
    all('SELECT id, slug, title, category FROM subjects ORDER BY id').forEach((s, si) => {
      const seed = CATALOG_SEED[s.slug];
      if (!seed) return;
      const [amin, amax, gp, sp] = seed;
      const teacher = one('SELECT teacher_id FROM groups WHERE subject_id = ? AND teacher_id IS NOT NULL ORDER BY id LIMIT 1', s.id)?.teacher_id ?? null;
      for (const [kind, price] of [['group', gp], ['solo', sp]]) {
        if (price == null) continue;
        if (one("SELECT 1 FROM groups WHERE subject_id = ? AND kind = ? AND format = 'onsite' AND city_id = ?", s.id, kind, city.id)) continue;
        const h = si * 7 + 11;
        const cap = kind === 'group' ? GROUP_CAPS[h % GROUP_CAPS.length] : SOLO_CAPS[h % SOLO_CAPS.length];
        const school = s.category === 'subjects';
        run(`INSERT INTO groups (subject_id, teacher_id, title, kind, format, city_id, age_min, age_max, capacity, price, grade_min, grade_max)
             VALUES (?,?,?,?,'onsite',?,?,?,?,?,?,?)`,
          s.id, teacher, `${s.title} – ${kind === 'solo' ? '1-na-1' : 'skupina'} (${city.name})`, kind, city.id, amin, amax, cap, price,
          school ? Math.min(13, Math.max(1, amin - 5)) : null, school ? Math.min(13, Math.max(1, amax - 5)) : null);
        n++;
      }
    });
    db.exec('PRAGMA user_version = 7');
    db.exec('COMMIT');
    console.log(`[DEV] ${city.name}: přidáno ${n} demo skupin.`);
  } catch (e) { db.exec('ROLLBACK'); throw e; }
};

const seedDemo = () => {
  if (one('SELECT 1 FROM users WHERE email = ?', TEST_EMAIL.teacher)) return;
  db.exec('BEGIN');
  try {
    const city = (slug) => one('SELECT id FROM cities WHERE slug = ?', slug)?.id ?? null;
    const subj = (slug) => one('SELECT id FROM subjects WHERE slug = ?', slug)?.id;
    const mkUser = (email, first, last, roleId, age = null) => {
      const id = Number(run(
        `INSERT INTO users (email, first_name, last_name, full_name, role_id, email_verified, profile_completed)
         VALUES (?,?,?,?,?,1,1)`, email, first, last, `${first} ${last}`, roleId).lastInsertRowid);
      if (age !== null) run('INSERT INTO children_profiles (user_id, child_name, date_of_birth, city_id, format) VALUES (?,?,?,?,?)',
        id, first, dobForAge(age), city('praha'), 'onsite');
      return id;
    };
    const petr = mkUser(TEST_EMAIL.student, 'Petr', 'Svoboda', 1, 11);
    const teacher = mkUser(TEST_EMAIL.teacher, 'Jan', 'Novák', 2);
    mkUser(TEST_EMAIL.admin, 'Test', 'Admin', 3);
    const anna = mkUser('anna.dvorakova' + TEST_DOMAIN, 'Anna', 'Dvořáková', 1, 12);
    const tomas = mkUser('tomas.kral' + TEST_DOMAIN, 'Tomáš', 'Král', 1, 10);

    const addGroup = (g, teacherId = null) => Number(run(
      `INSERT INTO groups (subject_id, teacher_id, title, kind, format, city_id, age_min, age_max, capacity, price, grade_min, grade_max)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      subj(g[0]), teacherId, g[1], g[2], g[3], g[4] ? city(g[4]) : null, g[5], g[6], g[7], g[8], g[9] ?? null, g[10] ?? null).lastInsertRowid);

    // Matematika 1.A – učitel Jan Novák, 3 žáci
    const math = addGroup(['matematika', 'Matematika 1.A', 'group', 'onsite', 'praha', 10, 13, 10, 790, 5, 7], teacher);
    for (const u of [petr, anna, tomas]) run('INSERT INTO group_students (group_id, user_id) VALUES (?,?)', math, u);

    const lesson = (d, h, room, url) => Number(run(
      'INSERT INTO schedule (group_id, starts_at, ends_at, room, online_url, changed_by) VALUES (?,?,?,?,?,?)',
      math, dayAt(d, h), dayAt(d, h + 1), room, url, teacher).lastInsertRowid);
    const past1 = lesson(-14, 14, '12', null);
    const past2 = lesson(-7, 14, '12', null);
    lesson(3, 14, '12', null);
    lesson(10, 14, null, 'https://meet.google.com/smart-school-mat');
    lesson(17, 14, '12', null);
    const mark = (sc, u, st) => run('INSERT INTO attendance (schedule_id, user_id, status) VALUES (?,?,?)', sc, u, st);
    mark(past1, petr, 'present'); mark(past1, anna, 'present'); mark(past1, tomas, 'present');
    mark(past2, petr, 'present'); mark(past2, anna, 'excused'); mark(past2, tomas, 'absent');

    const mat = (title, kind, url) => run(
      'INSERT INTO materials (subject_id, group_id, title, kind, url, uploaded_by) VALUES (?,?,?,?,?,?)',
      subj('matematika'), math, title, kind, url, teacher);
    mat('Zlomky – pracovní list', 'pdf', 'https://example.com/materialy/zlomky.pdf');
    mat('Video: sčítání zlomků', 'video', 'https://example.com/materialy/zlomky-video');
    mat('Domácí úkol č. 3', 'homework', 'https://example.com/materialy/ukol-3.pdf');

    const msg = (student, sender, body) => run(
      'INSERT INTO messages (group_id, student_id, sender_id, body) VALUES (?,?,?,?)', math, student, sender, body);
    msg(petr, teacher, 'Dobrý den, v pátek procvičujeme zlomky. Prosím, přineste si sešit a pravítko.');
    msg(petr, petr, 'Dobrý den, děkuji za informaci. Petr bude přítomen.');
    msg(anna, teacher, 'Dobrý den, Anna se minule omluvila. Látku najdete v materiálech.');
    msg(tomas, teacher, 'Dobrý den, prosím o omluvenku za poslední hodinu.');

    db.exec('COMMIT');
    console.log('[DEV] Vytvořena testovací data: Petr Svoboda (žák), Jan Novák (učitel), Test Admin, skupina Matematika 1.A.');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
};

if (DEV_SWITCH) {
  seedDemo();
  seedCatalog();
  seedStudentCourses();
  seedExtras();
  seedNewCity('ceske-budejovice');
  app.get('/api/dev/status', (req, res) => res.json({ dev: true }));
  app.post('/api/dev/switch-role', wrap(async (req, res) => {
    const email = TEST_EMAIL[req.body?.role];
    const u = email && one('SELECT id, role_id FROM users WHERE email = ?', email);
    if (!u) return fail(res, 400, 'Neplatná role.');
    setSession(res, u.id, ROLE[u.role_id]);
    res.json({ ok: true });
  }));
} else {
  app.get('/api/dev/status', (req, res) => res.json({ dev: false }));
}

/* ---------- Odesílání OTP ---------- */
let mailer = null;
const getMailer = () => {
  if (mailer || !process.env.SMTP_HOST) return mailer;
  mailer = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === '1',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined
  });
  return mailer;
};

const sendEmailOtp = async (to, code) => {
  const t = getMailer();
  if (!t) { if (IS_PROD) throw new Error('SMTP není nastaveno.'); console.log(`[DEV] E-mail OTP pro ${to}: ${code}`); return; }
  await t.sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to,
    subject: 'SmartSchool – ověřovací kód',
    text: `Váš ověřovací kód: ${code}\nPlatí 10 minut. Pokud jste o něj nežádali, ignorujte tuto zprávu.`,
    html: `<p>Váš ověřovací kód:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>Platí 10 minut. Pokud jste o něj nežádali, ignorujte tuto zprávu.</p>`
  });
};

// SMS přes Twilio REST API (bez další závislosti). Jiného poskytovatele stačí vyměnit v této funkci.
const sendSmsOtp = async (to, code) => {
  const { TWILIO_SID, TWILIO_TOKEN, TWILIO_FROM } = process.env;
  if (!TWILIO_SID || !TWILIO_TOKEN || !TWILIO_FROM) {
    if (IS_PROD) throw new Error('SMS brána není nastavena.');
    console.log(`[DEV] SMS OTP pro ${to}: ${code}`); return;
  }
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_SID}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${TWILIO_SID}:${TWILIO_TOKEN}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: to, From: TWILIO_FROM, Body: `SmartSchool: váš kód je ${code} (platí 10 min).` })
  });
  if (!r.ok) throw new Error(`SMS se nepodařilo odeslat (${r.status}).`);
};

const hashCode = (channel, identifier, code) =>
  crypto.createHmac('sha256', JWT_SECRET || 'dev').update(`${channel}:${identifier}:${code}`).digest('hex');
const safeEq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const newCode = () => String(crypto.randomInt(0, 1e6)).padStart(6, '0');

/* ---------- Validace identifikátorů ---------- */
const normEmail = (e) => String(e ?? '').trim().toLowerCase();
const validEmail = (e) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
// E.164: 9 číslic bez předvolby = ČR (+420)
const normPhone = (p) => {
  let x = String(p ?? '').replace(/[\s().-]/g, '');
  if (x.startsWith('00')) x = '+' + x.slice(2);
  if (/^\d{9}$/.test(x)) x = '+420' + x;
  return /^\+[1-9]\d{7,14}$/.test(x) ? x : null;
};
const validPassword = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 72; // bcrypt čte max. 72 B
const PASSWORD_MSG = 'Heslo musí mít 8 až 72 znaků.';

const parseIdentity = (channel, raw) => {
  if (channel === 'email') { const e = normEmail(raw); return validEmail(e) ? e : null; }
  if (channel === 'phone') return normPhone(raw);
  return null;
};
const findUser = (channel, identifier) =>
  one(`SELECT * FROM users WHERE ${channel === 'email' ? 'email' : 'phone'} = ?`, identifier);

/* Jednoduchý limiter v paměti (IP + cíl). Pro více instancí nahraďte Redisem. */
const hits = new Map();
const limited = (key, max, windowMs) => {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { hits.set(key, arr); return true; }
  arr.push(now); hits.set(key, arr); return false;
};
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some((t) => now - t < 3600e3)) hits.delete(k); }, 600e3).unref();

const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', BCRYPT_ROUNDS);

/* ---------- Registrace: e-mail / telefon + heslo + OTP ---------- */
const issueOtp = async (channel, identifier, passwordHash) => {
  const code = newCode();
  const now = Date.now();
  const prev = one('SELECT last_sent_at, password_hash FROM pending_registrations WHERE channel = ? AND identifier = ?', channel, identifier);
  passwordHash = passwordHash ?? prev?.password_hash;   // při opětovném odeslání zůstává původní heslo
  if (!passwordHash) { const err = new Error('Registrace nebyla nalezena. Začněte znovu.'); err.status = 404; throw err; }
  if (prev && now - prev.last_sent_at < OTP_RESEND_MS) {
    const wait = Math.ceil((OTP_RESEND_MS - (now - prev.last_sent_at)) / 1000);
    const err = new Error(`Kód lze odeslat znovu za ${wait} s.`); err.status = 429; err.retryAfter = wait; throw err;
  }
  // nejdřív rezervujeme slot (ochrana proti souběžným požadavkům), pak odesíláme
  run(`INSERT INTO pending_registrations (channel, identifier, password_hash, code_hash, attempts, expires_at, last_sent_at)
       VALUES (?,?,?,?,0,?,?)
       ON CONFLICT (channel, identifier) DO UPDATE SET
         password_hash = excluded.password_hash,
         code_hash = excluded.code_hash, attempts = 0, expires_at = excluded.expires_at, last_sent_at = excluded.last_sent_at`,
    channel, identifier, passwordHash, hashCode(channel, identifier, code), now + OTP_TTL_MS, now);
  try {
    await (channel === 'email' ? sendEmailOtp : sendSmsOtp)(identifier, code);
  } catch (e) {
    run('UPDATE pending_registrations SET last_sent_at = 0 WHERE channel = ? AND identifier = ?', channel, identifier);
    console.error('OTP send failed:', e.message);
    const err = new Error('Kód se nepodařilo odeslat. Zkuste to prosím později.'); err.status = 502; throw err;
  }
};

const rateErr = (res, e) => {
  if (e.retryAfter) res.set('Retry-After', String(e.retryAfter));
  return res.status(e.status || 500).json({ error: e.message, retryAfter: e.retryAfter });
};

app.post('/api/auth/register/start', wrap(async (req, res) => {
  const { channel, identifier: raw, password } = req.body;
  const identifier = parseIdentity(channel, raw);
  if (!identifier) return fail(res, 400, channel === 'phone' ? 'Zadejte platné telefonní číslo (např. +420 777 123 456).' : 'Zadejte platný e-mail.');
  if (!validPassword(password)) return fail(res, 400, PASSWORD_MSG);
  if (limited(`reg:${req.ip}`, 10, 3600e3)) return fail(res, 429, 'Příliš mnoho pokusů. Zkuste to později.');
  if (findUser(channel, identifier)) return fail(res, 409, 'Účet s těmito údaji již existuje. Přihlaste se.');
  try {
    await issueOtp(channel, identifier, await bcrypt.hash(password, BCRYPT_ROUNDS));
  } catch (e) { return rateErr(res, e); }
  res.json({ ok: true, resendIn: OTP_RESEND_MS / 1000 });
}));

app.post('/api/auth/register/resend', wrap(async (req, res) => {
  const { channel, identifier: raw } = req.body;
  const identifier = parseIdentity(channel, raw);
  if (!identifier) return fail(res, 400, 'Neplatné údaje.');
  if (limited(`resend:${req.ip}`, 20, 3600e3)) return fail(res, 429, 'Příliš mnoho pokusů. Zkuste to později.');
  const p = one('SELECT 1 FROM pending_registrations WHERE channel = ? AND identifier = ?', channel, identifier);
  if (!p) return fail(res, 404, 'Registrace nebyla nalezena. Začněte znovu.');
  try { await issueOtp(channel, identifier, null); } catch (e) { return rateErr(res, e); }
  res.json({ ok: true, resendIn: OTP_RESEND_MS / 1000 });
}));

app.post('/api/auth/register/verify', wrap(async (req, res) => {
  const { channel, identifier: raw, code } = req.body;
  const identifier = parseIdentity(channel, raw);
  if (!identifier || !/^\d{6}$/.test(String(code ?? ''))) return fail(res, 400, 'Zadejte 6místný kód.');
  const p = one('SELECT * FROM pending_registrations WHERE channel = ? AND identifier = ?', channel, identifier);
  if (!p || p.expires_at < Date.now()) return fail(res, 400, 'Kód vypršel. Vyžádejte si nový.');
  if (p.attempts >= OTP_MAX_ATTEMPTS) return fail(res, 429, 'Příliš mnoho chybných pokusů. Vyžádejte si nový kód.');
  if (!safeEq(p.code_hash, hashCode(channel, identifier, String(code)))) {
    run('UPDATE pending_registrations SET attempts = attempts + 1 WHERE channel = ? AND identifier = ?', channel, identifier);
    return fail(res, 400, 'Nesprávný kód.');
  }
  if (findUser(channel, identifier)) return fail(res, 409, 'Účet s těmito údaji již existuje. Přihlaste se.');

  const roleId = channel === 'email' && identifier === normEmail(ADMIN_EMAIL) ? 3 : 1;
  const r = run(
    `INSERT INTO users (email, phone, password_hash, role_id, email_verified, phone_verified, profile_completed)
     VALUES (?,?,?,?,?,?,?)`,
    channel === 'email' ? identifier : null, channel === 'phone' ? identifier : null, p.password_hash,
    roleId, channel === 'email' ? 1 : 0, channel === 'phone' ? 1 : 0, roleId === 1 ? 0 : 1);
  const id = Number(r.lastInsertRowid);
  run('INSERT INTO children_profiles (user_id) VALUES (?)', id);
  run('DELETE FROM pending_registrations WHERE channel = ? AND identifier = ?', channel, identifier);
  setSession(res, id, ROLE[roleId]);
  res.status(201).json({ ok: true });
}));

/* ---------- Přihlášení heslem (e-mail nebo telefon) ---------- */
app.post('/api/auth/login', wrap(async (req, res) => {
  const { channel, identifier: raw, password } = req.body;
  const identifier = parseIdentity(channel, raw);
  const bad = () => fail(res, 401, 'Nesprávný e-mail/telefon nebo heslo.');
  if (!identifier || typeof password !== 'string' || password.length > 200) return bad();
  if (limited(`login:${req.ip}:${identifier}`, 8, 15 * 60e3)) return fail(res, 429, 'Příliš mnoho pokusů. Zkuste to za chvíli.');
  const u = findUser(channel, identifier);
  const ok = await bcrypt.compare(password, u?.password_hash || DUMMY_HASH); // konstantní čas i pro neexistující účet
  if (!u || !u.password_hash || !ok) return bad();
  setSession(res, u.id, ROLE[u.role_id]);
  res.json({ ok: true });
}));

/* ---------- Google OAuth ---------- */
app.post('/api/auth/google', wrap(async (req, res) => {
  if (!req.body.credential) return fail(res, 400, 'Chybí přihlašovací údaje.');
  const ticket = await google.verifyIdToken({ idToken: req.body.credential, audience: GOOGLE_CLIENT_ID });
  const p = ticket.getPayload();
  if (!p.email_verified) return fail(res, 401, 'E-mail není ověřen.');
  const email = normEmail(p.email);
  const isAdmin = email === normEmail(ADMIN_EMAIL);

  // 1) znám Google účet, 2) znám ověřený e-mail (propojení s účtem vytvořeným heslem), 3) nový účet
  let u = one('SELECT id, role_id FROM users WHERE google_sub = ?', p.sub) || one('SELECT id, role_id FROM users WHERE email = ?', email);
  if (u) {
    run(`UPDATE users SET google_sub = COALESCE(google_sub, ?), email_verified = 1, avatar_url = COALESCE(?, avatar_url),
                          full_name = CASE WHEN full_name = '' THEN ? ELSE full_name END,
                          first_name = CASE WHEN first_name = '' THEN ? ELSE first_name END,
                          last_name = CASE WHEN last_name = '' THEN ? ELSE last_name END,
                          role_id = CASE WHEN ? THEN 3 ELSE role_id END,
                          profile_completed = CASE WHEN ? THEN 1 ELSE profile_completed END
         WHERE id = ?`,
      p.sub, p.picture ?? null, p.name ?? '', p.given_name ?? '', p.family_name ?? '', isAdmin ? 1 : 0, isAdmin ? 1 : 0, u.id);
  } else {
    const roleId = isAdmin ? 3 : 1;
    const r = run(
      `INSERT INTO users (google_sub, email, first_name, last_name, full_name, avatar_url, role_id, email_verified, profile_completed)
       VALUES (?,?,?,?,?,?,?,1,?)`,
      p.sub, email, p.given_name ?? '', p.family_name ?? '', p.name ?? '', p.picture ?? null, roleId, roleId === 1 ? 0 : 1);
    u = { id: Number(r.lastInsertRowid) };
    run('INSERT INTO children_profiles (user_id) VALUES (?)', u.id);
  }
  const fresh = one('SELECT id, role_id FROM users WHERE id = ?', u.id);
  setSession(res, fresh.id, ROLE[fresh.role_id]);
  res.json({ ok: true });
}));

app.post('/api/auth/logout', (req, res) => res.clearCookie('token').json({ ok: true }));

/* ---------- Profil ---------- */
const meOf = (id) => {
  const row = one(
    `SELECT u.id, u.email, u.phone, u.first_name, u.last_name, u.full_name, u.avatar_url, u.profile_completed,
            u.email_verified, u.phone_verified, (u.google_sub IS NOT NULL) AS via_google,
            r.code AS role, c.child_name, c.date_of_birth, c.city_id, ci.name AS city_name, c.format
       FROM users u JOIN roles r ON r.id = u.role_id
       LEFT JOIN children_profiles c ON c.user_id = u.id
       LEFT JOIN cities ci ON ci.id = c.city_id WHERE u.id = ?`, id);
  if (!row) return null;
  return { ...row, profile_completed: !!row.profile_completed, via_google: !!row.via_google,
           email_verified: !!row.email_verified, phone_verified: !!row.phone_verified,
           age: ageFrom(row.date_of_birth), dev: DEV_SWITCH,
           is_test: !!row.email && row.email.endsWith(TEST_DOMAIN) };
};

app.get('/api/me', auth(), wrap(async (req, res) => {
  const row = meOf(req.user.id);
  if (!row) return fail(res, 401, 'Přihlaste se prosím.');
  res.json(row);
}));

/* Veřejný katalog pro hlavní web (bez přihlášení, bez osobních údajů a učitelů) */
app.get('/api/catalog', wrap(async (req, res) => {
  const subjects = all('SELECT slug, title, category, formats, opens_on FROM subjects ORDER BY title');
  const groups = all(
    `SELECT g.id, s.slug AS subject, g.title, g.kind, g.format, g.city_id, g.age_min, g.age_max, g.grade_min, g.grade_max, g.price,
            MAX(0, g.capacity - (SELECT COUNT(*) FROM group_students x WHERE x.group_id = g.id)) AS seats,
            (SELECT MIN(sc.starts_at) FROM schedule sc WHERE sc.group_id = g.id AND sc.ends_at > ${NOW_ISO}) AS next_start,
            u.full_name AS teacher_name, u.experience_years AS teacher_exp
       FROM groups g JOIN subjects s ON s.id = g.subject_id LEFT JOIN users u ON u.id = g.teacher_id`);
  res.set('Cache-Control', 'no-cache');
  res.json({ subjects, groups });
}));

app.get('/api/cities', wrap(async (req, res) => {
  res.json(all('SELECT id, slug, name FROM cities').sort((a, b) => a.name.localeCompare(b.name, 'cs')));   // české řazení (Č za C)
}));

/* Odběr upozornění na otevření plánovaného kurzu (veřejné, bez přihlášení) */
app.post('/api/subjects/:slug/notify', wrap(async (req, res) => {
  const email = normEmail(req.body?.email);
  if (!validEmail(email)) return fail(res, 400, 'Zadejte platný e-mail.');
  if (limited(`notify:${req.ip}`, 10, 3600e3)) return fail(res, 429, 'Příliš mnoho pokusů. Zkuste to později.');
  const sub = one('SELECT id FROM subjects WHERE slug = ?', req.params.slug);
  if (!sub) return fail(res, 404, 'Kurz nebyl nalezen.');
  run('INSERT OR IGNORE INTO course_notifications (subject_id, email) VALUES (?,?)', sub.id, email);
  res.status(201).json({ ok: true });
}));

// Uložení anketky. E-mail / telefon / avatar se z těla NIKDY nepřebírají (zámek polí).
app.put('/api/profile', auth('student'), wrap(async (req, res) => {
  const { first_name, last_name, child_name, city_id, format } = req.body;
  let date_of_birth = String(req.body.date_of_birth ?? '').trim();
  const cz = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})$/.exec(date_of_birth);                  // 31.12.2015
  if (cz) date_of_birth = `${cz[3]}-${cz[2].padStart(2, '0')}-${cz[1].padStart(2, '0')}`;
  const fn = String(first_name ?? '').trim(), ln = String(last_name ?? '').trim();
  if (!fn || !ln || fn.length > 60 || ln.length > 60) return fail(res, 400, 'Vyplňte jméno a příjmení.');
  if (!validDob(date_of_birth)) return fail(res, 400, 'Zadejte datum narození dítěte ve formátu RRRR-MM-DD.');
  const age = ageFrom(date_of_birth);
  if (age === null || age < 0 || new Date(date_of_birth) > new Date()) return fail(res, 400, 'Datum narození nesmí být v budoucnosti.');
  if (age < AGE_MIN || age > AGE_MAX) return fail(res, 400, `Kurzy jsou určeny dětem ve věku ${AGE_MIN}–${AGE_MAX} let.`);
  if (!one('SELECT 1 FROM cities WHERE id = ?', city_id)) return fail(res, 400, 'Vyberte město ze seznamu.');
  if (!['online', 'onsite'].includes(format)) return fail(res, 400, 'Vyberte formát výuky.');
  const child = String(child_name ?? '').trim().slice(0, 60);

  db.exec('BEGIN');
  try {
    run('UPDATE users SET first_name = ?, last_name = ?, full_name = ?, profile_completed = 1 WHERE id = ?',
      fn, ln, `${fn} ${ln}`, req.user.id);
    run(`INSERT INTO children_profiles (user_id, child_name, date_of_birth, city_id, format) VALUES (?,?,?,?,?)
         ON CONFLICT (user_id) DO UPDATE SET child_name = excluded.child_name, date_of_birth = excluded.date_of_birth,
                                             city_id = excluded.city_id, format = excluded.format`,
      req.user.id, child, date_of_birth, Number(city_id), format);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ ok: true });
}));

/* ---------- Katalog kurzů ---------- */
/* Pravidla (věk se počítá z date_of_birth při každém požadavku):
   - online:  věk ✔, město se ignoruje
   - onsite:  věk ✔ a g.city_id = město (z ?city_id= v hlavičce webu, jinak z anketky)
   - scope:   all = online + prezenční v mém městě | offline | online */
const catalogOf = (userId, { scope = 'all', cityOverride } = {}) => {
  const p = one('SELECT date_of_birth, city_id FROM children_profiles WHERE user_id = ?', userId);
  const age = ageFrom(p?.date_of_birth);
  if (age === null) return [];
  const cityId = Number(cityOverride) || p.city_id;
  const where = {
    online: `:age BETWEEN g.age_min AND g.age_max AND g.format = 'online'`,
    offline: `:age BETWEEN g.age_min AND g.age_max AND g.format = 'onsite' AND g.city_id = :city`,
    all: `:age BETWEEN g.age_min AND g.age_max AND (g.format = 'online' OR (g.format = 'onsite' AND g.city_id = :city))`,
    joined: `EXISTS (SELECT 1 FROM group_students j WHERE j.group_id = g.id AND j.user_id = :uid)`,   // moje kurzy (platby)
    every: '1 = 1'                                                                                    // katalog všech kurzů
  }[scope];
  if (!where) return null;
  const params = { uid: userId, age, city: cityId ?? -1 };
  const sql =
    `SELECT g.id, g.title, g.kind, g.format, g.city_id, ci.name AS city_name, g.age_min, g.age_max, g.capacity, g.price,
            s.title AS subject, s.slug AS subject_slug, t.full_name AS teacher_name,
            g.capacity - (SELECT COUNT(*) FROM group_students x WHERE x.group_id = g.id) AS seats,
            EXISTS (SELECT 1 FROM group_students y WHERE y.group_id = g.id AND y.user_id = :uid) AS joined,
            (:age BETWEEN g.age_min AND g.age_max AND (g.format = 'online' OR g.city_id = :city)) AS eligible,
            (SELECT MIN(sc.starts_at) FROM schedule sc WHERE sc.group_id = g.id AND sc.ends_at > ${NOW_ISO}) AS next_start,
            ((SELECT COUNT(*) FROM schedule s1 WHERE s1.group_id = g.id) > 0
              AND NOT EXISTS (SELECT 1 FROM schedule s2 WHERE s2.group_id = g.id AND s2.ends_at > ${NOW_ISO})) AS is_completed
       FROM groups g JOIN subjects s ON s.id = g.subject_id LEFT JOIN cities ci ON ci.id = g.city_id
       LEFT JOIN users t ON t.id = g.teacher_id
      WHERE ${where}
      ORDER BY s.title, g.format DESC, g.kind`;
  // node:sqlite odmítne nepoužité pojmenované parametry
  const used = Object.fromEntries(Object.entries(params).filter(([k]) => sql.includes(':' + k)));
  return all(sql, used).map((r) => ({ ...r, joined: !!r.joined, eligible: !!r.eligible, is_completed: !!r.is_completed, nearest_lesson: r.next_start }));
};

app.get('/api/groups', auth('student'), needProfile, wrap(async (req, res) => {
  const rows = catalogOf(req.user.id, { scope: req.query.scope || 'all', cityOverride: req.query.city_id });
  if (rows === null) return fail(res, 400, 'Neplatný filtr.');
  res.json(rows);
}));

/* Moje kurzy: všechny skupiny žáka se stavem (probíhající / dokončený), nejbližší lekcí, docházkou a materiály.
   Dokončený kurz = má lekce v rozvrhu a žádná už neprobíhá ani nezačne (konec lekce je v minulosti). */
app.get('/api/student/my-courses', auth('student'), needProfile, wrap(async (req, res) => {
  const uid = req.user.id;
  const groups = all(
    `SELECT g.id, g.title, g.kind, g.format, g.price, g.age_min, g.age_max, g.capacity, ci.name AS city_name, s.title AS subject, s.slug AS subject_slug,
            t.full_name AS teacher_name, t.experience_years AS teacher_exp, gs.joined_at
       FROM group_students gs JOIN groups g ON g.id = gs.group_id JOIN subjects s ON s.id = g.subject_id
       LEFT JOIN cities ci ON ci.id = g.city_id LEFT JOIN users t ON t.id = g.teacher_id
      WHERE gs.user_id = ?`, uid);
  const out = groups.map((g) => {
    const tot = one('SELECT COUNT(*) AS n, MAX(ends_at) AS last_end FROM schedule WHERE group_id = ?', g.id);
    const left = one(`SELECT COUNT(*) AS n FROM schedule WHERE group_id = ? AND ends_at > ${NOW_ISO}`, g.id).n;
    const next = one(
      `SELECT id, starts_at, ends_at, room, online_url FROM schedule
        WHERE group_id = ? AND ends_at > ${NOW_ISO} ORDER BY starts_at LIMIT 1`, g.id);
    const marks = all(
      `SELECT a.status, COUNT(*) AS n FROM attendance a JOIN schedule sc ON sc.id = a.schedule_id
        WHERE sc.group_id = ? AND a.user_id = ? GROUP BY a.status`, g.id, uid);
    const cnt = (st) => marks.find((m) => m.status === st)?.n ?? 0;
    const marked = marks.reduce((sum, m) => sum + m.n, 0);
    return {
      ...g,
      lessons_total: tot.n, lessons_left: left, last_lesson_at: tot.last_end,
      is_completed: tot.n > 0 && left === 0,
      nearest_lesson: next ? { ...next } : null,
      attendance: { marked, present: cnt('present'), excused: cnt('excused'), absent: cnt('absent'),
                    pct: marked ? Math.round((cnt('present') / marked) * 100) : null },
      materials_count: one('SELECT COUNT(*) AS n FROM materials WHERE group_id = ?', g.id).n
    };
  });
  res.json(out);
}));

app.post('/api/groups/:id/join', auth('student'), needProfile, wrap(async (req, res) => {
  const p = one('SELECT date_of_birth, city_id FROM children_profiles WHERE user_id = ?', req.user.id);
  const age = ageFrom(p?.date_of_birth);
  if (one('SELECT 1 FROM group_students WHERE group_id = ? AND user_id = ?', Number(req.params.id), req.user.id))
    return fail(res, 409, 'Na tento kurz již jste přihlášeni.');
  const r = run(
    `INSERT OR IGNORE INTO group_students (group_id, user_id)
     SELECT g.id, :uid FROM groups g
      WHERE g.id = :gid AND :age BETWEEN g.age_min AND g.age_max
        AND (g.format = 'online' OR g.city_id = :city)
        AND (SELECT COUNT(*) FROM group_students WHERE group_id = g.id) < g.capacity`,
    { uid: req.user.id, gid: Number(req.params.id), age: age ?? -1, city: p?.city_id ?? -1 });
  if (!r.changes) return fail(res, 409, 'Skupina je plná, nebo nevyhovuje věku či městu.');
  const g = one('SELECT title, teacher_id FROM groups WHERE id = ?', Number(req.params.id));
  const me = one('SELECT full_name FROM users WHERE id = ?', req.user.id);
  if (g?.teacher_id) notify(g.teacher_id, 'enrollment', 'Nový žák ve skupině', `${me.full_name} se přihlásil(a) do skupiny „${g.title}“.`, '#/ucet/groups');
  res.json({ ok: true });
}));

/* Odhlášení z kurzu: zaplacená částka se nevrací, neuhrazené doklady kurzu se zruší, učitel dostane upozornění */
app.delete('/api/groups/:id/join', auth('student'), needProfile, wrap(async (req, res) => {
  const gid = Number(req.params.id);
  const g = one(`SELECT g.title, g.teacher_id,
      ((SELECT COUNT(*) FROM schedule s1 WHERE s1.group_id = g.id) > 0
        AND NOT EXISTS (SELECT 1 FROM schedule s2 WHERE s2.group_id = g.id AND s2.ends_at > ${NOW_ISO})) AS done
    FROM groups g JOIN group_students gs ON gs.group_id = g.id WHERE g.id = ? AND gs.user_id = ?`, gid, req.user.id);
  if (!g) return fail(res, 404, 'Na tento kurz nejste přihlášeni.');
  if (g.done) return fail(res, 400, 'Dokončený kurz nelze opustit.');
  db.exec('BEGIN');
  try {
    run('DELETE FROM group_students WHERE group_id = ? AND user_id = ?', gid, req.user.id);
    run("DELETE FROM payments WHERE user_id = ? AND group_id = ? AND status = 'due'", req.user.id, gid);
    const me = one('SELECT full_name FROM users WHERE id = ?', req.user.id);
    if (g.teacher_id) notify(g.teacher_id, 'cancellation', 'Žák se odhlásil ze skupiny', `${me.full_name} se odhlásil(a) ze skupiny „${g.title}“.`, '#/ucet/groups');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ ok: true });
}));

/* ---------- Notifikace ---------- */
const unreadMessages = (user) => {
  if (user.role === 'student')
    return one('SELECT COUNT(*) AS n FROM messages WHERE student_id = ? AND sender_id != ? AND read_at IS NULL', user.id, user.id).n;
  if (user.role === 'teacher')
    return one(`SELECT COUNT(*) AS n FROM messages m JOIN groups g ON g.id = m.group_id
                 WHERE g.teacher_id = ? AND m.sender_id = m.student_id AND m.read_at IS NULL`, user.id).n;
  return one('SELECT COUNT(*) AS n FROM messages WHERE sender_id = student_id AND read_at IS NULL').n;
};

app.get('/api/notifications/summary', auth(), wrap(async (req, res) => {
  res.json({
    notifications: one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0', req.user.id).n,
    messages: unreadMessages(req.user)
  });
}));

app.get('/api/notifications', auth(), wrap(async (req, res) => {
  res.json({
    unread: one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0', req.user.id).n,
    items: all('SELECT id, type, title, body, link, is_read, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50', req.user.id)
      .map((n) => ({ ...n, is_read: !!n.is_read }))
  });
}));

app.post('/api/notifications/read', auth(), wrap(async (req, res) => {
  const id = Number(req.body?.id);
  if (id) run('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', id, req.user.id);
  else run('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0', req.user.id);
  res.json({ ok: true });
}));

/* ---------- Platby: Stripe Checkout (karta, Google Pay, Apple Pay) + bankovní převod s QR kódem (SPAYD) ----------
   .env:  STRIPE_SECRET_KEY=sk_test_…      (Stripe Dashboard → Developers → API keys)
          STRIPE_WEBHOOK_SECRET=whsec_…    (volitelné; webhook URL: /api/webhooks/stripe)
          APP_URL=https://vase-domena.cz   (volitelné; návratové adresy po platbě)
          PAY_IBAN / PAY_ACCOUNT / PAY_HOLDER  (údaje pro převod a QR platbu)
   Balíček: npm install stripe */
const STRIPE_HELP = 'Online platba není nastavena. Do souboru .env vložte testovací klíč: STRIPE_SECRET_KEY=sk_test_… (Stripe Dashboard → Developers → API keys), nainstalujte balíček příkazem „npm install stripe“ a restartujte server.';
let stripeClient = null, stripeProblem = STRIPE_HELP;
function getStripe() {
  if (stripeClient) return stripeClient;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || !/^sk_(test|live)_/.test(key)) { stripeProblem = STRIPE_HELP; return null; }
  try { stripeClient = require('stripe')(key); }
  catch { stripeProblem = 'Chybí balíček stripe. Spusťte „npm install stripe“ a restartujte server.'; return null; }
  return stripeClient;
}
if (!process.env.STRIPE_SECRET_KEY) console.warn('[!] STRIPE_SECRET_KEY není nastaven – online platby nebudou fungovat. Přidejte do .env řádek STRIPE_SECRET_KEY=sk_test_… a spusťte „npm install stripe“.');
if (!process.env.PAY_IBAN) console.warn('[!] PAY_IBAN není nastaven – QR platba používá DEMO účet. Nastavte PAY_IBAN, PAY_ACCOUNT a PAY_HOLDER v .env.');

const invoiceNo = (r) => `SS-${r.period.replace('-', '')}-${String(r.id).padStart(4, '0')}`;
const invoiceVs = (r) => invoiceNo(r).replace(/\D/g, '');                  // 10 číslic: RRRRMM + číslo dokladu
const transferVs = (rows, userId) => rows.length === 1 ? invoiceVs(rows[0]) : `${rows[0].period.replace('-', '')}${String(userId).padStart(4, '0')}`;
const asciiUp = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 .,-]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
const bankInfo = () => ({
  holder: process.env.PAY_HOLDER || 'SmartSchool s.r.o.',
  account: process.env.PAY_ACCOUNT || '19-2000145399/0800',
  iban: String(process.env.PAY_IBAN || 'CZ6508000000192000145399').replace(/\s+/g, ''),
  demo: !process.env.PAY_IBAN
});

/* doklady uživatele podle :id (+ volitelně další ids); všechny musí patřit uživateli */
const payRowsOf = (userId, primaryId, ids) => {
  const want = [...new Set([Number(primaryId), ...(Array.isArray(ids) ? ids.map(Number) : [])].filter(Boolean))];
  if (!want.length) return null;
  const rows = all(`SELECT id, title, period, amount, status FROM payments WHERE user_id = ? AND id IN (${want.map(() => '?').join(',')}) ORDER BY id`, userId, ...want);
  return rows.length === want.length ? rows : null;
};

app.get('/api/student/payments', auth('student'), needProfile, wrap(async (req, res) => {
  const uid = req.user.id, period = periodNow();
  // doklady za aktuální měsíc vznikají automaticky pro každý aktivní (nedokončený) kurz
  const active = all(`SELECT g.id, g.title, g.price FROM group_students gs JOIN groups g ON g.id = gs.group_id
      WHERE gs.user_id = ? AND NOT ((SELECT COUNT(*) FROM schedule s1 WHERE s1.group_id = g.id) > 0
        AND NOT EXISTS (SELECT 1 FROM schedule s2 WHERE s2.group_id = g.id AND s2.ends_at > ${NOW_ISO}))`, uid);
  for (const g of active)
    run("INSERT OR IGNORE INTO payments (user_id, group_id, title, period, amount, status) VALUES (?,?,?,?,?,'due')", uid, g.id, g.title, period, g.price);
  const rows = all('SELECT id, group_id, title, period, amount, status, created_at, paid_at, submitted_at, method, vs FROM payments WHERE user_id = ? ORDER BY period DESC, id DESC', uid)
    .map((r) => ({ ...r, invoice: invoiceNo(r) }));
  const due = rows.filter((r) => r.status === 'due');
  res.json({
    period, due,
    pending: rows.filter((r) => r.status === 'pending'),
    total_due: due.reduce((sum, r) => sum + r.amount, 0),
    history: rows.filter((r) => r.status === 'paid').sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)))
  });
}));

/* ----- Stripe Checkout ----- */
const idsOfSession = (session) =>
  String(session.metadata?.paymentIds || session.metadata?.paymentId || '').split(',').map(Number).filter(Boolean);

/* Označí doklady ze zaplacené relace jako zaplacené (idempotentní; kontroluje částku a měnu) */
const settleStripeSession = (session) => {
  const ids = idsOfSession(session);
  const uid = Number(session.metadata?.userId);
  if (!ids.length || !uid) return 0;
  const rows = all(`SELECT id, amount, status FROM payments WHERE user_id = ? AND id IN (${ids.map(() => '?').join(',')})`, uid, ...ids);
  if (rows.length !== ids.length) return 0;
  const sum = rows.reduce((t, r) => t + r.amount, 0);
  if (session.amount_total !== sum * 100 || String(session.currency || '').toLowerCase() !== 'czk') return 0;
  const todo = rows.filter((r) => r.status !== 'paid');
  if (!todo.length) return 0;
  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    for (const r of todo) run("UPDATE payments SET status = 'paid', paid_at = ?, method = 'stripe', stripe_session = ? WHERE id = ?", now, session.id, r.id);
    notify(uid, 'payment', 'Platba přijata (Stripe)', `Zaplaceno ${todo.reduce((t, r) => t + r.amount, 0)} Kč za ${todo.length} ${todo.length === 1 ? 'kurz' : 'kurzy'}.`, '#/ucet/payments');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return todo.length;
};

app.post('/api/payments/:id/create-checkout-session', auth('student'), needProfile, wrap(async (req, res) => {
  const st = getStripe();
  if (!st) return fail(res, 503, stripeProblem);
  const rows = payRowsOf(req.user.id, req.params.id, req.body?.ids);
  if (!rows) return fail(res, 404, 'Doklad nenalezen.');
  if (rows.some((r) => r.status !== 'due')) return fail(res, 409, 'Některý z dokladů je už zaplacený nebo čeká na ověření.');
  if (rows.some((r) => r.amount < 15)) return fail(res, 400, 'Minimální částka online platby je 15 Kč.');
  const origin = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const me = one('SELECT email FROM users WHERE id = ?', req.user.id);
  let session;
  try {
    session = await st.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],                  // Stripe v rámci „card“ nabídne i Google Pay a Apple Pay (zapnuté v Dashboardu, Apple Pay vyžaduje HTTPS doménu)
      line_items: rows.map((r) => ({
        quantity: 1,
        price_data: { currency: 'czk', unit_amount: r.amount * 100, product_data: { name: r.title, description: `SmartSchool · období ${r.period} · doklad ${invoiceNo(r)}` } }
      })),
      metadata: { paymentId: String(Number(req.params.id)), paymentIds: rows.map((r) => r.id).join(','), userId: String(req.user.id) },
      client_reference_id: String(Number(req.params.id)),
      ...(me?.email && !me.email.endsWith(TEST_DOMAIN) ? { customer_email: me.email } : {}),
      success_url: `${origin}/?stripe_session={CHECKOUT_SESSION_ID}&pay=${Number(req.params.id)}`,
      cancel_url: `${origin}/?stripe_cancel=${Number(req.params.id)}`
    });
  } catch (e) {
    console.error('Stripe error:', e.message);
    return fail(res, 502, 'Platební bránu Stripe se nepodařilo kontaktovat. Zkontrolujte klíč STRIPE_SECRET_KEY.');
  }
  run(`UPDATE payments SET stripe_session = ? WHERE id IN (${rows.map(() => '?').join(',')})`, session.id, ...rows.map((r) => r.id));
  res.json({ ok: true, id: session.id, url: session.url });
}));

app.post('/api/payments/:id/verify-stripe', auth('student'), needProfile, wrap(async (req, res) => {
  const st = getStripe();
  if (!st) return fail(res, 503, stripeProblem);
  const sessionId = String(req.body?.sessionId ?? '');
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) return fail(res, 400, 'Neplatné ID platební relace.');
  let session;
  try { session = await st.checkout.sessions.retrieve(sessionId); }
  catch (e) { console.error('Stripe error:', e.message); return fail(res, 502, 'Stav platby se nepodařilo ověřit u Stripe.'); }
  if (Number(session.metadata?.userId) !== req.user.id || !idsOfSession(session).includes(Number(req.params.id))) return fail(res, 403, NO_ACCESS);
  if (session.payment_status !== 'paid') return res.json({ ok: true, paid: false, status: session.payment_status });
  res.json({ ok: true, paid: true, settled: settleStripeSession(session) });
}));

/* ----- Bankovní převod: QR platba (SPAYD) + potvrzení odeslání (čeká na ověření administrátorem) ----- */
app.post('/api/payments/:id/bank-transfer', auth('student'), needProfile, wrap(async (req, res) => {
  const rows = payRowsOf(req.user.id, req.params.id, req.body?.ids);
  if (!rows) return fail(res, 404, 'Doklad nenalezen.');
  if (rows.some((r) => r.status === 'paid')) return fail(res, 409, 'Některý z dokladů je už zaplacený.');
  const total = rows.reduce((t, r) => t + r.amount, 0);
  const vs = transferVs(rows, req.user.id);
  const bank = bankInfo();
  const msg = asciiUp(`SmartSchool ${rows.length === 1 ? rows[0].title : 'platba za kurzy'}`).slice(0, 60);
  const spayd = `SPD*1.0*ACC:${bank.iban}*AM:${total.toFixed(2)}*CC:CZK*X-VS:${vs}*MSG:${msg}`;    // Czech QR Platba
  res.json({ spayd, vs, amount: total, ...bank });
}));

app.post('/api/payments/:id/confirm-transfer', auth('student'), needProfile, wrap(async (req, res) => {
  const rows = payRowsOf(req.user.id, req.params.id, req.body?.ids);
  if (!rows) return fail(res, 404, 'Doklad nenalezen.');
  if (rows.some((r) => r.status !== 'due')) return fail(res, 409, 'Některý z dokladů je už zaplacený nebo čeká na ověření.');
  const vs = transferVs(rows, req.user.id), now = new Date().toISOString();
  const total = rows.reduce((t, r) => t + r.amount, 0);
  const me = one('SELECT full_name, email FROM users WHERE id = ?', req.user.id);
  db.exec('BEGIN');
  try {
    for (const r of rows) run("UPDATE payments SET status = 'pending', method = 'qr', vs = ?, submitted_at = ? WHERE id = ? AND status = 'due'", vs, now, r.id);
    for (const a of all('SELECT id FROM users WHERE role_id = 3'))
      notify(a.id, 'payment', 'Platba čeká na ověření', `${me.full_name || me.email}: ${total} Kč, variabilní symbol ${vs}.`, '#/ucet/payadmin');
    notify(req.user.id, 'payment', 'Převod čeká na ověření', `Platba ${total} Kč (VS ${vs}) bude potvrzena po ověření administrátorem.`, '#/ucet/payments');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ ok: true, vs, total });
}));

/* ----- Admin: ověření převodů ----- */
app.get('/api/admin/payments', auth('admin'), wrap(async (req, res) => {
  const rows = all(`SELECT p.id, p.user_id, p.title, p.period, p.amount, p.vs, p.submitted_at, u.full_name, u.email
                      FROM payments p JOIN users u ON u.id = p.user_id WHERE p.status = 'pending' ORDER BY p.submitted_at, p.id`);
  const by = new Map();
  for (const r of rows) {
    const k = `${r.user_id}|${r.vs}`;
    if (!by.has(k)) by.set(k, { id: r.id, vs: r.vs, student: r.full_name || r.email, email: r.email, submitted_at: r.submitted_at, items: [], total: 0 });
    const b = by.get(k);
    b.items.push({ id: r.id, title: r.title, period: r.period, amount: r.amount, invoice: invoiceNo(r) });
    b.total += r.amount;
  }
  res.json({ batches: [...by.values()] });
}));

const pendingBatch = (id) => {
  const p = one("SELECT user_id, vs FROM payments WHERE id = ? AND status = 'pending'", Number(id));
  return p ? all("SELECT id, user_id, amount FROM payments WHERE user_id = ? AND vs IS ? AND status = 'pending'", p.user_id, p.vs) : [];
};

app.post('/api/admin/payments/:id/approve', auth('admin'), wrap(async (req, res) => {
  const batch = pendingBatch(req.params.id);
  if (!batch.length) return fail(res, 404, 'Platba nečeká na ověření.');
  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    for (const r of batch) run("UPDATE payments SET status = 'paid', paid_at = ?, method = 'qr' WHERE id = ?", now, r.id);
    notify(batch[0].user_id, 'payment', 'Platba přijata (převod)', `Převod ${batch.reduce((t, r) => t + r.amount, 0)} Kč byl ověřen. Děkujeme!`, '#/ucet/payments');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ ok: true, approved: batch.length });
}));

app.post('/api/admin/payments/:id/reject', auth('admin'), wrap(async (req, res) => {
  const batch = pendingBatch(req.params.id);
  if (!batch.length) return fail(res, 404, 'Platba nečeká na ověření.');
  db.exec('BEGIN');
  try {
    for (const r of batch) run("UPDATE payments SET status = 'due', method = NULL, vs = NULL, submitted_at = NULL WHERE id = ?", r.id);
    notify(batch[0].user_id, 'payment', 'Převod nebyl potvrzen', 'Platbu se nepodařilo ověřit. Doklady jsou opět ke zaplacení, případně kontaktujte školu.', '#/ucet/payments');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ ok: true });
}));

/* ---------- Rozvrh ---------- */
app.get('/api/schedule', auth(), needProfile, wrap(async (req, res) => {
  const { id, role } = req.user;
  const scope = { student: 'gs.user_id = ?1', teacher: 'g.teacher_id = ?1', admin: '?1 = ?1' }[role];
  const { from, to } = req.query;
  const ranged = from && to;
  if (ranged && (isNaN(new Date(from)) || isNaN(new Date(to)))) return fail(res, 400, 'Neplatné období.');
  const rows = all(
    `SELECT DISTINCT sc.id, sc.starts_at, sc.ends_at, sc.room, sc.online_url, sc.is_extra,
            (SELECT a.status FROM attendance a WHERE a.schedule_id = sc.id AND a.user_id = ?1) AS my_status,
            g.id AS group_id, g.title AS group_title, g.format, g.kind, s.title AS subject,
            ci.name AS city_name, t.full_name AS teacher_name
       FROM schedule sc JOIN groups g ON g.id = sc.group_id JOIN subjects s ON s.id = g.subject_id
       LEFT JOIN cities ci ON ci.id = g.city_id LEFT JOIN users t ON t.id = g.teacher_id
       LEFT JOIN group_students gs ON gs.group_id = g.id
      WHERE ${scope} AND ${ranged ? 'sc.starts_at >= ?2 AND sc.starts_at < ?3' : "sc.starts_at > datetime('now', '-1 day')"}
      ORDER BY sc.starts_at LIMIT ${ranged ? 600 : 100}`,
    ...(ranged ? [id, new Date(from).toISOString(), new Date(to).toISOString()] : [id]));
  res.json(rows);
}));

/* Žák se předem omluví z budoucí lekce: předvyplní se docházka „omluven“ a lektor dostane upozornění.
   Učitel může docházku později přepsat. Zrušení omluvy je možné do začátku lekce. */
const lessonOfStudent = (userId, lessonId) => one(
  `SELECT sc.id, sc.group_id, sc.starts_at, g.title AS group_title, g.teacher_id, s.title AS subject
     FROM schedule sc JOIN groups g ON g.id = sc.group_id JOIN subjects s ON s.id = g.subject_id
     JOIN group_students gs ON gs.group_id = g.id AND gs.user_id = ?
    WHERE sc.id = ?`, userId, lessonId);

app.post('/api/student/lessons/:id/excuse', auth('student'), needProfile, wrap(async (req, res) => {
  const l = lessonOfStudent(req.user.id, Number(req.params.id));
  if (!l) return fail(res, 404, 'Lekce nenalezena.');
  if (new Date(l.starts_at) <= new Date()) return fail(res, 400, 'Lekce už začala, omluvit se lze jen předem.');
  const cur = one('SELECT status FROM attendance WHERE schedule_id = ? AND user_id = ?', l.id, req.user.id);
  if (cur && cur.status !== 'excused') return fail(res, 409, 'K této lekci už je docházka zapsána.');
  const reason = String(req.body?.reason ?? '').trim().slice(0, 200);
  run(`INSERT INTO attendance (schedule_id, user_id, status) VALUES (?,?,'excused')
       ON CONFLICT (schedule_id, user_id) DO UPDATE SET status = 'excused'`, l.id, req.user.id);
  if (!cur) {
    const me = one('SELECT full_name FROM users WHERE id = ?', req.user.id);
    notify(l.teacher_id, 'announcement', 'Omluvenka z lekce',
      `${me.full_name} se omlouvá z lekce ${l.subject} – ${l.group_title} (${csDate(l.starts_at)})${reason ? `. Důvod: ${reason}` : '.'}`, '#/ucet/groups');
  }
  res.json({ ok: true });
}));

app.delete('/api/student/lessons/:id/excuse', auth('student'), needProfile, wrap(async (req, res) => {
  const l = lessonOfStudent(req.user.id, Number(req.params.id));
  if (!l) return fail(res, 404, 'Lekce nenalezena.');
  if (new Date(l.starts_at) <= new Date()) return fail(res, 400, 'Lekce už začala.');
  const r = run("DELETE FROM attendance WHERE schedule_id = ? AND user_id = ? AND status = 'excused'", l.id, req.user.id);
  if (r.changes) {
    const me = one('SELECT full_name FROM users WHERE id = ?', req.user.id);
    notify(l.teacher_id, 'announcement', 'Omluvenka zrušena', `${me.full_name} omluvu z lekce ${l.subject} – ${l.group_title} (${csDate(l.starts_at)}) zrušil(a).`, '#/ucet/groups');
  }
  res.json({ ok: true });
}));

app.patch('/api/schedule/:id', auth('teacher', 'admin'), wrap(async (req, res) => {
  const { starts_at, ends_at, room, online_url } = req.body;
  if (online_url && !isHttp(online_url)) return fail(res, 400, 'Neplatný odkaz.');
  if ((starts_at && isNaN(new Date(starts_at))) || (ends_at && isNaN(new Date(ends_at)))) return fail(res, 400, 'Neplatný termín.');
  const row = one(
    `SELECT sc.starts_at, sc.ends_at, sc.room, sc.online_url, sc.group_id, g.teacher_id, g.title AS group_title, s.title AS subject
       FROM schedule sc JOIN groups g ON g.id = sc.group_id JOIN subjects s ON s.id = g.subject_id WHERE sc.id = ?`,
    req.params.id);
  if (!row) return fail(res, 404, 'Lekce nenalezena.');
  if (req.user.role === 'teacher') {
    if (row.teacher_id !== req.user.id) return fail(res, 403, 'Nemáte oprávnění.');
    if (new Date(row.starts_at) - Date.now() < LOCK_MS)
      return fail(res, 423, 'Změna rozvrhu méně než 48h předem není možná. Kontaktujte administrátora.');
    if (starts_at && new Date(starts_at) - Date.now() < LOCK_MS)
      return fail(res, 400, 'Nový termín musí být alespoň 48 hodin v budoucnu.');
  }
  if (starts_at && ends_at && !(new Date(ends_at) > new Date(starts_at))) return fail(res, 400, 'Konec lekce musí být po začátku.');
  const next = {
    starts_at: starts_at ? new Date(starts_at).toISOString() : row.starts_at,
    ends_at: ends_at ? new Date(ends_at).toISOString() : row.ends_at,
    room: room ?? row.room, online_url: online_url ?? row.online_url
  };
  run(`UPDATE schedule SET starts_at = ?2, ends_at = ?3, room = ?4, online_url = ?5, changed_by = ?6 WHERE id = ?1`,
    req.params.id, next.starts_at, next.ends_at, next.room, next.online_url, req.user.id);

  const moved = next.starts_at !== row.starts_at || next.ends_at !== row.ends_at;
  const place = next.room !== row.room || next.online_url !== row.online_url;
  let notified = 0;
  if (moved || place) {
    const what = moved ? `původně ${csDate(row.starts_at)} → nově ${csDate(next.starts_at)}` : 'změnilo se místo konání';
    notified = notifyStudents(row.group_id, 'schedule', 'Rozvrh byl změněn', `${row.subject} – ${row.group_title}: ${what}.`, '#/ucet/schedule', req.user.id);
  }
  res.json({ ok: true, from: row.starts_at, to: next.starts_at, notified });
}));

/* ---------- Materiály ---------- */
app.get('/api/materials', auth(), needProfile, wrap(async (req, res) => {
  const { id, role } = req.user;
  const scope = {
    student: 'm.group_id IN (SELECT group_id FROM group_students WHERE user_id = ?1)',
    teacher: 'm.group_id IN (SELECT id FROM groups WHERE teacher_id = ?1)',
    admin: '?1 = ?1'
  }[role];
  res.json(all(
    `SELECT m.id, m.title, m.kind, m.url, m.created_at, s.title AS subject,
            g.title AS group_title, u.full_name AS uploader
       FROM materials m JOIN subjects s ON s.id = m.subject_id
       LEFT JOIN groups g ON g.id = m.group_id JOIN users u ON u.id = m.uploaded_by
      WHERE ${scope} ORDER BY s.title, m.created_at DESC`, id));
}));

app.post('/api/materials', auth('teacher', 'admin'), wrap(async (req, res) => {
  const { group_id, title, kind, url } = req.body;
  if (!title?.trim() || !['pdf', 'link', 'video', 'homework'].includes(kind) || !isHttp(url))
    return fail(res, 400, 'Vyplňte název, typ a platný odkaz (http/https).');
  const g = one('SELECT subject_id, teacher_id, title FROM groups WHERE id = ?', group_id);
  if (!g || (req.user.role === 'teacher' && g.teacher_id !== req.user.id)) return fail(res, 403, NO_ACCESS);
  run('INSERT INTO materials (subject_id, group_id, title, kind, url, uploaded_by) VALUES (?,?,?,?,?,?)',
    g.subject_id, group_id, title.trim(), kind, url, req.user.id);
  notifyStudents(group_id, 'material', 'Nový studijní materiál', `${title.trim()} – ${g.title}`, '#/ucet/materials', req.user.id);
  res.status(201).json({ ok: true });
}));

app.delete('/api/materials/:id', auth('teacher', 'admin'), wrap(async (req, res) => {
  const m = one('SELECT m.id, g.teacher_id FROM materials m LEFT JOIN groups g ON g.id = m.group_id WHERE m.id = ?', req.params.id);
  if (!m) return fail(res, 404, 'Materiál nenalezen.');
  if (req.user.role === 'teacher' && m.teacher_id !== req.user.id) return fail(res, 403, NO_ACCESS);
  run('DELETE FROM materials WHERE id = ?', m.id);
  res.json({ ok: true });
}));

/* ---------- Docházka ---------- */
app.get('/api/attendance', auth('student'), needProfile, wrap(async (req, res) => {
  res.json(all(
    `SELECT sc.starts_at, g.title AS group_title, s.title AS subject, a.status
       FROM attendance a JOIN schedule sc ON sc.id = a.schedule_id
       JOIN groups g ON g.id = sc.group_id JOIN subjects s ON s.id = g.subject_id
      WHERE a.user_id = ? ORDER BY sc.starts_at DESC LIMIT 100`, req.user.id));
}));

app.get('/api/attendance/lesson/:id', auth('teacher', 'admin'), wrap(async (req, res) => {
  const sc = one('SELECT group_id FROM schedule WHERE id = ?', req.params.id);
  if (!sc) return fail(res, 404, 'Lekce nenalezena.');
  if (!ownsGroup(req.user, sc.group_id)) return fail(res, 403, NO_ACCESS);
  res.json(all('SELECT user_id, status FROM attendance WHERE schedule_id = ?', req.params.id));
}));

app.put('/api/attendance/lesson/:id', auth('teacher', 'admin'), wrap(async (req, res) => {
  const lessonId = Number(req.params.id);
  const sc = one('SELECT group_id FROM schedule WHERE id = ?', lessonId);
  if (!sc) return fail(res, 404, 'Lekce nenalezena.');
  if (!ownsGroup(req.user, sc.group_id)) return fail(res, 403, NO_ACCESS);
  const members = new Set(studentsOf(sc.group_id));
  const valid = (Array.isArray(req.body.marks) ? req.body.marks : [])
    .map((m) => ({ user_id: Number(m.user_id), status: m.status }))
    .filter((m) => STATUSES.includes(m.status) && members.has(m.user_id));
  if (!valid.length) return fail(res, 400, 'Nebyl předán žádný platný záznam docházky.');
  db.exec('BEGIN');
  try {
    // záznam = (lekce, žák); lekce nese skupinu (kurz) i datum
    for (const m of valid)
      run(`INSERT INTO attendance (schedule_id, user_id, status) VALUES (?,?,?)
           ON CONFLICT (schedule_id, user_id) DO UPDATE SET status = excluded.status`, lessonId, m.user_id, m.status);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ ok: true, saved: valid.length });
}));

/* ---------- Učitel ---------- */
app.get('/api/teacher/groups', auth('teacher'), wrap(async (req, res) => {
  const groups = all(
    `SELECT g.id, g.title, g.kind, g.format, g.capacity, s.title AS subject, ci.name AS city_name
       FROM groups g JOIN subjects s ON s.id = g.subject_id LEFT JOIN cities ci ON ci.id = g.city_id
      WHERE g.teacher_id = ? ORDER BY s.title, g.title`, req.user.id);
  const studs = all(
    `SELECT gs.group_id, u.id, u.full_name, c.child_name, c.date_of_birth
       FROM group_students gs JOIN groups g ON g.id = gs.group_id JOIN users u ON u.id = gs.user_id
       LEFT JOIN children_profiles c ON c.user_id = u.id
      WHERE g.teacher_id = ? ORDER BY u.full_name`, req.user.id);
  res.json(groups.map((g) => ({ ...g, students: studs.filter((s) => s.group_id === g.id)
    .map(({ date_of_birth, ...s }) => ({ ...s, age: ageFrom(date_of_birth) })) })));
}));

app.get('/api/teacher/groups/:id/lessons', auth('teacher'), wrap(async (req, res) => {
  if (!ownsGroup(req.user, req.params.id)) return fail(res, 403, NO_ACCESS);
  res.json(all(
    `SELECT id, starts_at, ends_at, is_extra FROM schedule WHERE group_id = ?
        AND starts_at BETWEEN strftime('%Y-%m-%dT%H:%M:%fZ','now','-90 days') AND strftime('%Y-%m-%dT%H:%M:%fZ','now','+60 days')
      ORDER BY starts_at DESC`, req.params.id));
}));

/* Učitel přidá mimořádnou / nestandardní lekci mimo pravidelný rozvrh (jen do svých skupin) */
app.post('/api/teacher/schedule', auth('teacher'), wrap(async (req, res) => {
  const { group_id, starts_at, ends_at, room, online_url } = req.body;
  const gid = Number(group_id);
  const g = one(`SELECT g.id, g.title, s.title AS subject FROM groups g JOIN subjects s ON s.id = g.subject_id
                  WHERE g.id = ? AND g.teacher_id = ?`, gid, req.user.id);
  if (!g) return fail(res, 403, NO_ACCESS);
  const start = new Date(starts_at), end = new Date(ends_at);
  if (isNaN(start) || isNaN(end) || !(end > start)) return fail(res, 400, 'Zadejte platný začátek a konec (konec musí být po začátku).');
  if (end - start > 8 * 36e5) return fail(res, 400, 'Lekce nemůže trvat déle než 8 hodin.');
  if (start <= new Date()) return fail(res, 400, 'Termín musí být v budoucnosti.');
  if (online_url && !isHttp(online_url)) return fail(res, 400, 'Neplatný online odkaz.');
  const s = start.toISOString(), e = end.toISOString();
  const clash = one(`SELECT sc.id FROM schedule sc JOIN groups x ON x.id = sc.group_id
                      WHERE x.teacher_id = ? AND sc.starts_at < ? AND sc.ends_at > ?`, req.user.id, e, s);
  if (clash) return fail(res, 409, 'V tomto čase už máte jinou lekci.');
  run(`INSERT INTO schedule (group_id, starts_at, ends_at, room, online_url, changed_by, is_extra) VALUES (?,?,?,?,?,?,1)`,
    gid, s, e, room ? String(room).trim().slice(0, 20) || null : null, online_url || null, req.user.id);
  const notified = notifyStudents(gid, 'schedule', 'Mimořádná lekce v rozvrhu', `${g.subject} – ${g.title}: ${csDate(s)}.`, '#/ucet/schedule', req.user.id);
  res.status(201).json({ ok: true, notified });
}));

/* ---------- Chat ---------- */
app.get('/api/conversations', auth(), needProfile, wrap(async (req, res) => {
  const { id, role } = req.user;
  if (role === 'student') {
    // jen lektoři skupin, kde je žák zapsán (probíhající i dokončené); jedna konverzace na lektora, titulek = jméno lektora
    const rows = all(
      `SELECT g.id AS group_id, g.teacher_id, g.title AS group_title, COALESCE(NULLIF(t.full_name, ''), t.email) AS teacher_name
         FROM group_students gs JOIN groups g ON g.id = gs.group_id JOIN users t ON t.id = g.teacher_id
        WHERE gs.user_id = ? ORDER BY gs.joined_at DESC, g.id DESC`, id);
    const byTeacher = new Map();
    for (const r of rows) {
      if (!byTeacher.has(r.teacher_id))
        byTeacher.set(r.teacher_id, { group_id: r.group_id, student_id: id, teacher_id: r.teacher_id,
          label: r.teacher_name, teacher_name: r.teacher_name, group_title: r.group_title, group_ids: [] });
      byTeacher.get(r.teacher_id).group_ids.push(r.group_id);
    }
    const list = [...byTeacher.values()].map((c) => ({ ...c, unread: one(
      `SELECT COUNT(*) AS n FROM messages WHERE student_id = ? AND sender_id != student_id AND read_at IS NULL
          AND group_id IN (${c.group_ids.map(() => '?').join(',')})`, id, ...c.group_ids).n }));
    return res.json(list.sort((a, b) => a.label.localeCompare(b.label, 'cs')));
  }
  const scope = { teacher: 'g.teacher_id = ?1', admin: '?1 = ?1' }[role];
  res.json(all(
    `SELECT g.id AS group_id, u.id AS student_id, u.full_name || ' — ' || g.title AS label, g.title AS group_title,
            t.full_name AS teacher_name,
            (SELECT COUNT(*) FROM messages m WHERE m.group_id = g.id AND m.student_id = u.id AND m.read_at IS NULL AND m.sender_id = m.student_id) AS unread
       FROM group_students gs JOIN groups g ON g.id = gs.group_id JOIN users u ON u.id = gs.user_id
       LEFT JOIN users t ON t.id = g.teacher_id
      WHERE ${scope} ORDER BY g.title, u.full_name`, id));
}));

const canChat = (user, groupId, studentId) => {
  if (user.role === 'admin') return true;
  if (user.role === 'student')
    return !!one(`SELECT 1 FROM group_students gs JOIN groups g ON g.id = gs.group_id
                   WHERE gs.group_id = ? AND gs.user_id = ? AND gs.user_id = ? AND g.teacher_id IS NOT NULL`, groupId, studentId, user.id);
  return !!one(`SELECT 1 FROM groups g JOIN group_students gs ON gs.group_id = g.id
                 WHERE g.id = ? AND gs.user_id = ? AND g.teacher_id = ?`, groupId, studentId, user.id);
};

app.get('/api/messages', auth(), needProfile, wrap(async (req, res) => {
  const gid = Number(req.query.group_id), sid = Number(req.query.student_id);
  if (!gid || !sid || !canChat(req.user, gid, sid)) return fail(res, 403, 'Nemáte oprávnění.');
  // student vidí celou korespondenci se svým lektorem (všechny jeho skupiny, kde je žák zapsán)
  const gids = req.user.role === 'student'
    ? all(`SELECT g2.id FROM groups g2 JOIN group_students s2 ON s2.group_id = g2.id AND s2.user_id = ?1
            WHERE g2.teacher_id = (SELECT teacher_id FROM groups WHERE id = ?2)`, sid, gid).map((r) => r.id)
    : [gid];
  if (!gids.length) return res.json([]);
  const ph = gids.map(() => '?').join(',');
  const rows = all(
    `SELECT m.id, m.sender_id, u.full_name, r.code AS sender_role, g.title AS group_title, m.body, m.created_at
       FROM messages m JOIN users u ON u.id = m.sender_id JOIN roles r ON r.id = u.role_id JOIN groups g ON g.id = m.group_id
      WHERE m.group_id IN (${ph}) AND m.student_id = ? ORDER BY m.created_at LIMIT 200`, ...gids, sid);
  // otevření konverzace = přečtení zpráv protistrany
  run(`UPDATE messages SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE group_id IN (${ph}) AND student_id = ? AND read_at IS NULL
          AND ${req.user.role === 'student' ? 'sender_id != student_id' : 'sender_id = student_id'}`, ...gids, sid);
  res.json(rows);
}));

app.post('/api/messages', auth(), needProfile, wrap(async (req, res) => {
  const { group_id, student_id, body } = req.body;
  if (!body?.trim()) return fail(res, 400, 'Zpráva je prázdná.');
  if (!canChat(req.user, group_id, student_id)) return fail(res, 403, 'Nemáte oprávnění.');
  run('INSERT INTO messages (group_id, student_id, sender_id, body) VALUES (?,?,?,?)',
    group_id, student_id, req.user.id, body.trim());
  res.status(201).json({ ok: true });
}));

app.post('/api/messages/broadcast', auth('teacher', 'admin'), wrap(async (req, res) => {
  const { group_id, body } = req.body;
  if (!body?.trim() || body.length > 2000) return fail(res, 400, 'Zpráva je prázdná nebo příliš dlouhá.');
  if (!ownsGroup(req.user, group_id)) return fail(res, 403, NO_ACCESS);
  const r = run(
    `INSERT INTO messages (group_id, student_id, sender_id, body)
     SELECT group_id, user_id, ?2, ?3 FROM group_students WHERE group_id = ?1`,
    group_id, req.user.id, body.trim());
  const g = one('SELECT title FROM groups WHERE id = ?', group_id);
  notifyStudents(group_id, 'announcement', `Oznámení – ${g.title}`, body.trim(), '#/ucet/chat', req.user.id);
  res.status(201).json({ sent: r.changes });
}));

/* ---------- Admin ---------- */
app.get('/api/admin/users', auth('admin'), wrap(async (req, res) => {
  const users = all(`SELECT u.id, u.first_name, u.last_name, u.full_name, u.email, u.phone, u.experience_years, r.code AS role
                       FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.created_at DESC`);
  // skupiny uživatele (žák = zapsané, učitel = vedené): obor, typ a město slouží ke kompaktnímu seskupení a vyhledávání
  const links = all(
    `SELECT gs.user_id AS user_id, g.id AS id, g.title AS title, s.title AS subject, g.kind AS kind, g.format AS format, ci.name AS city,
            (SELECT COUNT(*) FROM group_students x WHERE x.group_id = g.id) AS taken
       FROM group_students gs JOIN groups g ON g.id = gs.group_id JOIN subjects s ON s.id = g.subject_id
       LEFT JOIN cities ci ON ci.id = g.city_id
     UNION ALL
     SELECT g.teacher_id, g.id, g.title, s.title, g.kind, g.format, ci.name,
            (SELECT COUNT(*) FROM group_students x WHERE x.group_id = g.id)
       FROM groups g JOIN subjects s ON s.id = g.subject_id LEFT JOIN cities ci ON ci.id = g.city_id
      WHERE g.teacher_id IS NOT NULL`);
  const by = new Map();
  for (const l of links) {
    if (!by.has(l.user_id)) by.set(l.user_id, []);
    by.get(l.user_id).push({ id: l.id, title: l.title, subject: l.subject, kind: l.kind, format: l.format, city: l.city, taken: l.taken });
  }
  res.json(users.map((u) => ({ ...u, groups: by.get(u.id) || [] })));
}));

/* Smazání účtu žáka / učitele. Žák se odepíše ze všech skupin (cascade), učitel zůstane u skupin jako „bez lektora“.
   Administrátory a vlastní účet mazat nelze. */
app.delete('/api/admin/users/:id', auth('admin'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const u = one('SELECT u.id, u.role_id FROM users u WHERE u.id = ?', id);
  if (!u) return fail(res, 404, 'Uživatel nenalezen.');
  if (id === req.user.id) return fail(res, 400, 'Vlastní účet smazat nelze.');
  if (u.role_id === 3) return fail(res, 400, 'Administrátora nelze smazat. Nejprve změňte jeho roli.');
  const groups = one('SELECT COUNT(*) AS n FROM groups WHERE teacher_id = ?', id).n;
  db.exec('BEGIN');
  try {
    run('DELETE FROM messages WHERE sender_id = ?', id);                          // zprávy odeslané uživatelem (FK bez cascade)
    run('UPDATE materials SET uploaded_by = ? WHERE uploaded_by = ?', req.user.id, id);   // materiály kurzů zůstanou, autorem je admin
    run('UPDATE schedule SET changed_by = NULL WHERE changed_by = ?', id);
    run('DELETE FROM users WHERE id = ?', id);   // cascade: profil, zápisy do skupin, docházka, notifikace, platby; groups.teacher_id -> NULL
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ ok: true, groups_unassigned: groups });
}));

app.patch('/api/admin/users/:id/role', auth('admin'), wrap(async (req, res) => {
  const roleId = { student: 1, teacher: 2, admin: 3 }[req.body.role];
  if (!roleId) return fail(res, 400, 'Neplatná role.');
  if (Number(req.params.id) === req.user.id) return fail(res, 400, 'Vlastní roli změnit nelze.');
  run('UPDATE users SET role_id = ? WHERE id = ?', roleId, req.params.id);
  syncCompleted(Number(req.params.id), roleId);
  res.json({ ok: true });
}));

app.get('/api/admin/subjects', auth('admin'), wrap(async (req, res) => {
  res.json(all('SELECT id, slug, title, category, formats FROM subjects ORDER BY category, title'));
}));

app.post('/api/admin/subjects', auth('admin'), wrap(async (req, res) => {
  const { slug, title, category, formats = 'both' } = req.body;
  if (!/^[a-z0-9-]{2,60}$/.test(slug ?? '') || !title?.trim() || title.length > 60
      || !CATEGORIES.includes(category) || !['group', 'solo', 'both'].includes(formats))
    return fail(res, 400, 'Vyplňte název, kód (a-z, 0-9, -), kategorii a formáty.');
  if (one('SELECT 1 FROM subjects WHERE slug = ?', slug)) return fail(res, 409, 'Obor s tímto kódem již existuje.');
  run('INSERT INTO subjects (slug, title, category, formats) VALUES (?,?,?,?)', slug, title.trim(), category, formats);
  res.status(201).json({ ok: true });
}));

app.delete('/api/admin/subjects/:id', auth('admin'), wrap(async (req, res) => {
  run('DELETE FROM subjects WHERE id = ?', req.params.id);
  res.json({ ok: true });
}));

app.get('/api/admin/groups', auth('admin'), wrap(async (req, res) => {
  res.json(all(
    `SELECT g.*, s.title AS subject, ci.name AS city_name,
            (SELECT COUNT(*) FROM group_students x WHERE x.group_id = g.id) AS taken
       FROM groups g JOIN subjects s ON s.id = g.subject_id LEFT JOIN cities ci ON ci.id = g.city_id
      ORDER BY s.title, g.title`));
}));

/* Lektor vyučuje prezenčně v jednom městě: nová / přesunutá prezenční skupina musí být v městě, kde už učí.
   (Starší data s více městy zůstávají platná – povolená jsou města, kde lektor už prezenčně učí.) */
const teacherCities = (teacherId, exceptGroupId = 0) =>
  all(`SELECT DISTINCT c.id, c.name FROM groups g JOIN cities c ON c.id = g.city_id
        WHERE g.teacher_id = ? AND g.format = 'onsite' AND g.id != ? ORDER BY c.name`, teacherId, exceptGroupId);
const cityConflict = (teacherId, cityId, exceptGroupId = 0) => {
  const cs = teacherCities(teacherId, exceptGroupId);
  return cs.length && !cs.some((c) => c.id === Number(cityId)) ? cs : null;
};
const cityMsg = (cs) => `Lektor již vyučuje prezenčně ${cs.length === 1 ? `v městě ${cs[0].name}` : `v městech: ${cs.map((c) => c.name).join(', ')}`}.`;

app.post('/api/admin/groups', auth('admin'), wrap(async (req, res) => {
  const g = req.body;
  const subj = one('SELECT category, formats FROM subjects WHERE id = ?', g.subject_id);
  if (subj?.category === 'sport' && g.format === 'online') return fail(res, 400, 'Sport lze vyučovat pouze prezenčně.');
  const hasGrades = g.grade_min != null || g.grade_max != null;
  const gradesOk = !hasGrades || (subj?.category === 'subjects' && Number.isInteger(g.grade_min) && Number.isInteger(g.grade_max)
    && g.grade_min >= 1 && g.grade_max <= 13 && g.grade_min <= g.grade_max);
  if (subj && ['group', 'solo'].includes(g.kind) && subj.formats !== 'both' && subj.formats !== g.kind)
    return fail(res, 400, subj.formats === 'group' ? 'Tento obor má pouze skupinové lekce.' : 'Tento obor má pouze individuální lekce.');
  const ok = g.title?.trim() && subj && gradesOk
    && ['group', 'solo'].includes(g.kind) && ['online', 'onsite'].includes(g.format)
    && (g.format === 'online' || one('SELECT 1 FROM cities WHERE id = ?', g.city_id))
    && g.age_min >= 4 && g.age_max <= 17 && g.age_min <= g.age_max && g.capacity >= 1 && g.price >= 0
    && (!g.teacher_id || one('SELECT 1 FROM users WHERE id = ? AND role_id = 2', g.teacher_id));
  if (!ok) return fail(res, 400, 'Zkontrolujte údaje skupiny (věk 4–17, kapacita ≥ 1, učitel musí mít roli Učitel, prezenční skupina vyžaduje město, ročník 1–13 jen u školních předmětů).');
  if (g.format === 'onsite' && g.teacher_id) {
    const cs = cityConflict(Number(g.teacher_id), g.city_id);
    if (cs) return fail(res, 400, cityMsg(cs));
  }
  run(`INSERT INTO groups (subject_id, teacher_id, title, kind, format, city_id, age_min, age_max, capacity, price, grade_min, grade_max)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    g.subject_id, g.teacher_id ?? null, g.title.trim(), g.kind, g.format, g.format === 'online' ? null : g.city_id,
    g.age_min, g.age_max, g.capacity, g.price, hasGrades ? g.grade_min : null, hasGrades ? g.grade_max : null);
  res.status(201).json({ ok: true });
}));

app.patch('/api/admin/groups/:id', auth('admin'), wrap(async (req, res) => {
  const { teacher_id, price, capacity } = req.body;
  const taken = one('SELECT COUNT(*) AS n FROM group_students WHERE group_id = ?', req.params.id).n;
  if (!(price >= 0) || !(capacity >= Math.max(1, taken)))
    return fail(res, 400, 'Cena nebo kapacita je neplatná (kapacita nesmí být menší než počet žáků).');
  if (teacher_id && !one('SELECT 1 FROM users WHERE id = ? AND role_id = 2', teacher_id))
    return fail(res, 400, 'Vybraný uživatel není učitel.');
  if (teacher_id) {
    const cur = one('SELECT format, city_id, teacher_id FROM groups WHERE id = ?', req.params.id);
    if (cur?.format === 'onsite' && Number(teacher_id) !== cur.teacher_id) {       // kontrola jen při změně lektora
      const cs = cityConflict(Number(teacher_id), cur.city_id, Number(req.params.id));
      if (cs) return fail(res, 400, cityMsg(cs));
    }
  }
  run('UPDATE groups SET teacher_id = ?, price = ?, capacity = ? WHERE id = ?',
    teacher_id ?? null, price, capacity, req.params.id);
  res.json({ ok: true });
}));

app.post('/api/admin/schedule', auth('admin'), wrap(async (req, res) => {
  const { group_id, starts_at, ends_at, room, online_url } = req.body;
  if (!one('SELECT 1 FROM groups WHERE id = ?', group_id) || !(new Date(ends_at) > new Date(starts_at)))
    return fail(res, 400, 'Vyberte skupinu a platný čas (konec musí být po začátku).');
  if (online_url && !isHttp(online_url)) return fail(res, 400, 'Neplatný online odkaz.');
  run(`INSERT INTO schedule (group_id, starts_at, ends_at, room, online_url, changed_by) VALUES (?,?,?,?,?,?)`,
    group_id, new Date(starts_at).toISOString(), new Date(ends_at).toISOString(), room || null, online_url || null, req.user.id);
  const gi = one('SELECT g.title, g.teacher_id, s.title AS subject FROM groups g JOIN subjects s ON s.id = g.subject_id WHERE g.id = ?', group_id);
  notifyStudents(group_id, 'schedule', 'Nová lekce v rozvrhu', `${gi.subject} – ${gi.title}: ${csDate(new Date(starts_at).toISOString())}.`, '#/ucet/schedule');
  if (gi.teacher_id) notify(gi.teacher_id, 'schedule', 'Nová lekce v rozvrhu', `${gi.title}: ${csDate(new Date(starts_at).toISOString())}.`, '#/ucet/schedule');
  res.status(201).json({ ok: true });
}));

app.use((err, req, res, next) => {
  console.error(err);
  fail(res, 500, 'Došlo k chybě serveru. Zkuste to prosím později.');
});

app.listen(PORT, () => console.log(`SmartSchool běží na portu ${PORT}`));