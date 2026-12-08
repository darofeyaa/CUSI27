'use strict';

const GOOGLE_CLIENT_ID = "127996022592-bhuv5aihuf1eljvj1oa5ubljdhrbc6tp.apps.googleusercontent.com";
const LOCK_MS = 48 * 36e5;
const LOCK_MESSAGE = 'Změna rozvrhu méně než 48h předem není možná.';

const ROLE_NAMES = {
  student: 'Žák',
  teacher: 'Učitel',
  admin: 'Administrátor'
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const $ = (id) => document.getElementById(id);

const czk = new Intl.NumberFormat('cs-CZ');

const fmtDate = (d) => {
  if (!d) return '';
  const date = new Date(d);
  return date.toLocaleDateString('cs-CZ', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

/* Hledání bez diakritiky a bez ohledu na velikost písmen */
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const isHttpUrl = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
const fmtDay = (d) => new Date(d).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });
/* „pá 9. 11. 15:00–16:00“ */
const fmtLessonSlot = (start, end) => {
  const s = new Date(start);
  const day = new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' }).format(s);
  const hm = (d) => new Intl.DateTimeFormat('cs-CZ', { hour: '2-digit', minute: '2-digit' }).format(d);
  return `${day} ${hm(s)}${end ? `–${hm(new Date(end))}` : ''}`;
};

const toLocalInput = (d) => {
  if (!d) return '';
  const date = new Date(d);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const ageOf = (dob, now = new Date()) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob || '')) return null;
  const [y, m, d] = dob.split('-').map(Number);
  let a = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) a--;
  return a;
};
const isoToday = (shiftYears = 0) => {
  const d = new Date(); d.setFullYear(d.getFullYear() + shiftYears);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const isLocked = (start) => new Date(start) - Date.now() < LOCK_MS;
const placeOf = (l) => l.online_url ? `<a href="${esc(l.online_url)}" target="_blank" rel="noopener">Online</a>` : esc(l.room || 'TBA');
const seatsBadge = (seats) => seats <= 0 ? '<span class="badge full">Obsazeno</span>'
  : seats <= 3 ? '<span class="badge few">Poslední místa</span>' : '<span class="badge free">Volná místa</span>';
const skeletons = (n) => `<div class="skeleton-wrap">${'<div class="skeleton"></div>'.repeat(n)}</div>`;

/* Katalog kurzů žáka: filtrování a řazení běží nad již načtenými daty v paměti, vykresluje se jen jedna „stránka“ karet */
const CAT_PAGE = 24;
const COLL = new Intl.Collator('cs');
const CAT_SORTS = {
  rel: ['Doporučené', (a, b) => Number(b.g.joined) - Number(a.g.joined) || Number(b.g.eligible) - Number(a.g.eligible)],
  name: ['Název A–Z', (a, b) => COLL.compare(a.g.title, b.g.title)],
  price_asc: ['Cena: od nejnižší', (a, b) => a.g.price - b.g.price],
  price_desc: ['Cena: od nejvyšší', (a, b) => b.g.price - a.g.price],
  soon: ['Nejbližší lekce', (a, b) => String(a.g.next_start || '~').localeCompare(String(b.g.next_start || '~'))]
};

const icon = (name) => `<svg class="ico" aria-hidden="true"><use href="#i-${name}"/></svg>`;

const RULE_48H = 'Změna rozvrhu méně než 48h předem není možná';
const yearsText = (n) => n === 1 ? '1 rok' : n >= 2 && n <= 4 ? `${n} roky` : `${n} let`;
const sqlDate = (s) => String(s).includes('T') ? s : `${String(s).replace(' ', 'T')}Z`;   // SQLite datetime('now') je v UTC

/* Datum narození: vždy DD.MM.RRRR (na serveru RRRR-MM-DD) */
const fmtDob = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}.${m[2]}.${m[1]}` : ''; };
const parseDob = (txt) => {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(String(txt ?? '').trim());
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};
const maskDob = (el) => {
  const digits = el.value.replace(/\D/g, '').slice(0, 8);
  el.value = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join('.')
    + (digits.length === 2 || digits.length === 4 ? '.' : '');
};

/* ---------- Kalendář ---------- */
const WEEKDAYS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];
const CAL_H0 = 7, CAL_H1 = 21, CAL_HOUR_PX = 48;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const startOfWeek = (d) => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const dayKey = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const hm = (d) => new Intl.DateTimeFormat('cs-CZ', { hour: '2-digit', minute: '2-digit' }).format(new Date(d));
const longDate = (d) => new Intl.DateTimeFormat('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(d));
const slotText = (a, b) => `${longDate(a)}, ${hm(a)}–${hm(b)}`;

const calRange = (c) => {
  if (c.view === 'week') {
    const from = startOfWeek(c.anchor);
    return { from, to: addDays(from, 7), days: Array.from({ length: 7 }, (_, i) => addDays(from, i)) };
  }
  const from = startOfWeek(new Date(c.anchor.getFullYear(), c.anchor.getMonth(), 1));
  return { from, to: addDays(from, 42), days: Array.from({ length: 42 }, (_, i) => addDays(from, i)) };
};
const calTitle = (c, r) => {
  if (c.view === 'week') {
    const a = r.days[0], b = r.days[6];
    return `${a.getDate()}. ${a.getMonth() + 1}. – ${b.getDate()}. ${b.getMonth() + 1}. ${b.getFullYear()}`;
  }
  return new Intl.DateTimeFormat('cs-CZ', { month: 'long', year: 'numeric' }).format(c.anchor);
};
/* rozmístění překrývajících se lekcí v jednom dni vedle sebe */
const layoutDay = (evs) => {
  const lanes = [];
  const items = evs.map((e) => {
    const s = +new Date(e.starts_at), en = +new Date(e.ends_at);
    let lane = lanes.findIndex((end) => end <= s);
    if (lane < 0) { lane = lanes.length; lanes.push(0); }
    lanes[lane] = en;
    return { e, lane };
  });
  return { items, n: Math.max(1, lanes.length) };
};

/* Minimální generátor QR kódu (byte režim, korekce M, verze 1–10 = až 213 bajtů) → pole řádků boolean */
const makeQr = (text) => {
  const bytes = [...new TextEncoder().encode(text)];
  const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26], BLK = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  const raw = (v) => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; };
  const cap = (v) => Math.floor(raw(v) / 8) - ECC[v] * BLK[v];
  let ver = 1;
  while (4 + (ver < 10 ? 8 : 16) + bytes.length * 8 > cap(ver) * 8) { if (++ver > 10) throw new Error('QR: text je příliš dlouhý'); }

  // datové bity
  const bits = [];
  const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(4, 4); put(bytes.length, ver < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  const capBits = cap(ver) * 8;
  put(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xEC; data.length < cap(ver); pad ^= 0xEC ^ 0x11) data.push(pad);

  // Reed–Solomon
  const mul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z; };
  const divisor = (deg) => { const r = new Array(deg).fill(0); r[deg - 1] = 1; let root = 1;
    for (let i = 0; i < deg; i++) { for (let j = 0; j < deg; j++) { r[j] = mul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; } root = mul(root, 2); } return r; };
  const remainder = (d, div) => { const r = div.map(() => 0); for (const b of d) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= mul(c, f); }); } return r; };
  const nb = BLK[ver], eccLen = ECC[ver], rawCw = Math.floor(raw(ver) / 8);
  const shortN = nb - (rawCw % nb), shortLen = Math.floor(rawCw / nb), div = divisor(eccLen), blocks = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const len = shortLen - eccLen + (i < shortN ? 0 : 1);
    const dat = data.slice(k, k + len); k += len;
    const ecc = remainder(dat, div);
    if (i < shortN) dat.push(0);
    blocks.push(dat.concat(ecc));
  }
  const all = [];
  for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== shortLen - eccLen || j >= shortN) all.push(b[i]); });

  // matice
  const size = ver * 4 + 17;
  const m = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const setF = (x, y, d) => { m[y][x] = d; fn[y][x] = true; };
  for (let i = 0; i < size; i++) { setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
    if (x >= 0 && x < size && y >= 0 && y < size) setF(x, y, d !== 2 && d !== 4); } };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const na = ver === 1 ? 0 : Math.floor(ver / 7) + 2;
  const pos = [];
  if (na) { const step = Math.ceil((ver * 4 + 4) / (na * 2 - 2)) * 2; pos.push(6); for (let p = size - 7; pos.length < na; p -= step) pos.splice(1, 0, p); }
  pos.forEach((px, i) => pos.forEach((py, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === na - 1) || (i === na - 1 && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setF(px + dx, py + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const fmt = (mask) => {
    let rem = mask; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const b = ((mask << 10) | rem) ^ 0x5412, bit = (i) => ((b >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) setF(8, i, bit(i));
    setF(8, 7, bit(6)); setF(8, 8, bit(7)); setF(7, 8, bit(8));
    for (let i = 9; i < 15; i++) setF(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) setF(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) setF(8, size - 15 + i, bit(i));
    setF(8, size - 8, true);
  };
  fmt(0);
  if (ver >= 7) {
    let rem = ver; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    const b = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) { const d = ((b >>> i) & 1) !== 0, a = size - 11 + (i % 3), c = Math.floor(i / 3); setF(a, c, d); setF(c, a, d); }
  }
  // data
  let k = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
      if (!fn[y][x] && k < all.length * 8) { m[y][x] = ((all[k >>> 3] >>> (7 - (k & 7))) & 1) !== 0; k++; }
    }
  }
  const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
  const apply = (mask) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[mask](x, y)) m[y][x] = !m[y][x]; };
  const penalty = () => {
    let p = 0, dark = 0;
    for (let y = 0; y < size; y++) for (const horiz of [true, false]) {
      let run = 1;
      for (let i = 1; i < size; i++) {
        const a = horiz ? m[y][i] : m[i][y], b = horiz ? m[y][i - 1] : m[i - 1][y];
        if (a === b) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1;
      }
    }
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
    m.forEach((r) => r.forEach((v) => { if (v) dark++; }));
    return p + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
  };
  let best = 0, bestP = Infinity;
  for (let mask = 0; mask < 8; mask++) { apply(mask); fmt(mask); const p = penalty(); if (p < bestP) { bestP = p; best = mask; } apply(mask); }
  apply(best); fmt(best);
  return m;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAY_LABELS = { stripe: 'Online (Stripe)', qr: 'Bankovní převod (QR)', gpay: 'Google Pay', apple: 'Apple Pay', card: 'Platební karta', test: 'Test' };
const asciiUp = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 .,-]/g, ' ').replace(/\s+/g, ' ').toUpperCase().trim();
const qrSvg = (text) => {
  const m = makeQr(text), n = m.length, q = 4;
  let d = '';
  m.forEach((row, y) => row.forEach((v, x) => { if (v) d += `M${x + q} ${y + q}h1v1h-1z`; }));
  return `<svg class="co-qr" viewBox="0 0 ${n + 2 * q} ${n + 2 * q}" role="img" aria-label="QR kód pro platbu" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
};

const MAT_KINDS = { homework: 'Domácí úkoly', pdf: 'Prezentace a PDF', video: 'Videa', link: 'Odkazy' };
const MAT_ICONS = { homework: 'book', pdf: 'file', video: 'youtube', link: 'globe' };
const ATT_LABELS = { present: ['free', 'Přítomen'], excused: ['few', 'Omluven'], absent: ['full', 'Nepřítomen'] };

const http = async (url, opts = {}) => {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || 'Chyba při komunikaci se serverem.');
    e.code = data.code; e.status = res.status; e.retryAfter = data.retryAfter;
    throw e;
  }
  return data;
};

const API = {
  me: () => http('/api/me'),
  google: (credential) => http('/api/auth/google', { method: 'POST', body: { credential } }),
  login: (body) => http('/api/auth/login', { method: 'POST', body }),
  regStart: (body) => http('/api/auth/register/start', { method: 'POST', body }),
  regResend: (body) => http('/api/auth/register/resend', { method: 'POST', body }),
  regVerify: (body) => http('/api/auth/register/verify', { method: 'POST', body }),
  cities: () => http('/api/cities'),
  logout: () => http('/api/auth/logout', { method: 'POST' }),
  switchRole: (role) => http('/api/dev/switch-role', { method: 'POST', body: { role } }),
  saveProfile: (body) => http('/api/profile', { method: 'PUT', body }),
  myCourses: () => http('/api/student/my-courses'),
  groups: (scope = 'all', cityId) => http(`/api/groups?scope=${scope}${cityId ? `&city_id=${cityId}` : ''}`),
  join: (id) => http(`/api/groups/${id}/join`, { method: 'POST' }),
  schedule: (from, to) => http(`/api/schedule${from ? `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` : ''}`),
  leave: (id) => http(`/api/groups/${id}/join`, { method: 'DELETE' }),
  payments: () => http('/api/student/payments'),
  checkoutSession: (id, body) => http(`/api/payments/${id}/create-checkout-session`, { method: 'POST', body: body || {} }),
  verifyStripe: (id, sessionId) => http(`/api/payments/${id}/verify-stripe`, { method: 'POST', body: { sessionId } }),
  bankTransfer: (id, body) => http(`/api/payments/${id}/bank-transfer`, { method: 'POST', body: body || {} }),
  confirmTransfer: (id, body) => http(`/api/payments/${id}/confirm-transfer`, { method: 'POST', body: body || {} }),
  adminPayments: () => http('/api/admin/payments'),
  approvePay: (id) => http(`/api/admin/payments/${id}/approve`, { method: 'POST' }),
  rejectPay: (id) => http(`/api/admin/payments/${id}/reject`, { method: 'POST' }),
  moveLesson: (id, body) => http(`/api/schedule/${id}`, { method: 'PATCH', body }),
  materials: () => http('/api/materials'),
  conversations: () => http('/api/conversations'),
  messages: (g, s) => http(`/api/messages?group_id=${g}&student_id=${s}`),
  send: (body) => http('/api/messages', { method: 'POST', body }),
  users: () => http('/api/admin/users'),
  setRole: (id, role) => http(`/api/admin/users/${id}/role`, { method: 'PATCH', body: { role } }),
  attendance: () => http('/api/attendance'),
  teacherGroups: () => http('/api/teacher/groups'),
  groupLessons: (g) => http(`/api/teacher/groups/${g}/lessons`),
  lessonMarks: (s) => http(`/api/attendance/lesson/${s}`),
  saveMarks: (s, marks) => http(`/api/attendance/lesson/${s}`, { method: 'PUT', body: { marks } }),
  broadcast: (body) => http('/api/messages/broadcast', { method: 'POST', body }),
  delMaterial: (id) => http(`/api/materials/${id}`, { method: 'DELETE' }),
  subjects: () => http('/api/admin/subjects'),
  addSubject: (body) => http('/api/admin/subjects', { method: 'POST', body }),
  delSubject: (id) => http(`/api/admin/subjects/${id}`, { method: 'DELETE' }),
  adminGroups: () => http('/api/admin/groups'),
  addGroup: (body) => http('/api/admin/groups', { method: 'POST', body }),
  saveGroup: (id, body) => http(`/api/admin/groups/${id}`, { method: 'PATCH', body }),
  addLesson: (body) => http('/api/admin/schedule', { method: 'POST', body }),
  addExtraLesson: (body) => http('/api/teacher/schedule', { method: 'POST', body }),
  delUser: (id) => http(`/api/admin/users/${id}`, { method: 'DELETE' }),
  excuse: (id, body) => http(`/api/student/lessons/${id}/excuse`, { method: 'POST', body: body || {} }),
  unexcuse: (id) => http(`/api/student/lessons/${id}/excuse`, { method: 'DELETE' })
};

const MENU = {
  student: [
    ['Učení', [['schedule', 'calendar', 'Můj rozvrh'], ['courses', 'book', 'Moje kurzy'], ['attendance', 'chart', 'Docházka a výsledky']]],
    ['Materiály a komunikace', [['materials', 'file', 'Materiály'], ['chat', 'chat', 'Zprávy']]],
    ['Finance a profil', [['payments', 'card', 'Platby'], ['settings', 'settings', 'Nastavení profilu']]]
  ],
  teacher: [
    ['Výuka', [['schedule', 'calendar', 'Rozvrh hodin'], ['groups', 'users', 'Moje skupiny a žáci']]],
    ['Materiály a komunikace', [['materials', 'file', 'Správa materiálů'], ['chat', 'mail', 'Zprávy žákům']]]
  ],
  admin: [
    ['Uživatelé a nabídka', [['users', 'user', 'Správa uživatelů'], ['catalog', 'book', 'Správa oborů a skupin']]],
    ['Provoz', [['schedule', 'calendar', 'Celkový rozvrh'], ['materials', 'file', 'Všechny materiály'], ['payadmin', 'card', 'Platby k ověření'], ['chat', 'chat', 'Systémový chat']]]
  ]
};

const CATEGORY_TITLES = {
  sport: 'Sport', subjects: 'Školní předměty', languages: 'Cizí jazyky', music: 'Hudba',
  creative: 'Tvořivost', coding: 'Programování', other: 'Další obory'
};
const FORMAT_TITLES = { both: 'Skupina i 1-na-1', group: 'Pouze skupinové', solo: 'Pouze individuální' };
const tabIds = (role) => MENU[role]?.flatMap(([, items]) => items.map((i) => i[0])) || [];
const labelOf = (role, tab) => tab === 'onboarding' ? 'Dokončete registraci'
  : MENU[role]?.flatMap(([, items]) => items).find((i) => i[0] === tab)?.[2] || 'Můj účet';
const options = (list, key, label, selected) =>
  list.map((x) => `<option value="${x[key]}"${x[key] === selected ? ' selected' : ''}>${esc(x[label])}</option>`).join('');

/* ---------- Notifikace: zvonek s červeným kroužkem + odznak nových zpráv ----------
   Centrální modul: souhrn (počet nepřečtených notifikací a zpráv) se načítá každých 20 s,
   seznam notifikací se načte po otevření zvonku. Samotný log je v tabulce notifications. */
const NOTIF_ICONS = { schedule: 'calendar', material: 'file', announcement: 'mail', enrollment: 'users', cancellation: 'user', payment: 'card', system: 'spark' };

class Notifier {
  constructor(account) {
    this.acc = account;
    this.timer = null;
    this.sum = { notifications: 0, messages: 0 };
    this.wrap = $('bell-wrap');
    this.dot = $('bell-dot');
    this.panel = $('notif-panel');
    $('bell')?.addEventListener('click', (e) => { e.stopPropagation(); this.toggle(); });
    document.addEventListener('click', (e) => { if (this.panel && !this.panel.hidden && !e.target.closest('#bell-wrap')) this.close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.close(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.timer) this.refresh(); });
  }

  start() {
    this.stop();
    if (this.wrap) this.wrap.hidden = false;
    this.refresh();
    this.timer = setInterval(() => this.refresh(), 20000);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.sum = { notifications: 0, messages: 0 };
    this.close();
    if (this.wrap) this.wrap.hidden = true;
    this.render();
  }

  async refresh() {
    try { this.sum = await http('/api/notifications/summary'); this.render(); } catch { /* offline: ponecháme poslední stav */ }
  }

  render() {
    const n = this.sum.notifications;
    if (this.dot) {
      this.dot.hidden = n <= 0;
      this.dot.textContent = n > 9 ? '9+' : String(n);
    }
    $('bell')?.setAttribute('aria-label', n > 0 ? `Oznámení (${n} nových)` : 'Oznámení');
    // odznak nových zpráv u položky „Zprávy“ v menu kabinetu
    const m = this.sum.messages;
    this.acc.nav?.querySelectorAll('.cab-item[data-tab="chat"]').forEach((b) => {
      b.querySelector('.nav-badge')?.remove();
      if (m > 0) b.insertAdjacentHTML('beforeend', `<span class="nav-badge" title="Nové zprávy">${icon('chat')}${m > 9 ? '9+' : m}</span>`);
    });
  }

  close() {
    if (!this.panel) return;
    this.panel.hidden = true;
    $('bell')?.setAttribute('aria-expanded', 'false');
  }

  async toggle() {
    if (!this.panel) return;
    if (!this.panel.hidden) return this.close();
    this.panel.hidden = false;
    $('bell')?.setAttribute('aria-expanded', 'true');
    this.panel.innerHTML = '<p class="notif-empty">Načítám…</p>';
    try {
      const { items, unread } = await http('/api/notifications');
      this.panel.innerHTML = `
        <div class="notif-head"><strong>Oznámení</strong>
          <button type="button" class="link-btn" data-notif-all ${unread ? '' : 'disabled'}>Označit vše jako přečtené</button></div>
        ${items.length ? `<ul class="notif-list">${items.map((n) => `
          <li><button type="button" class="notif-item${n.is_read ? '' : ' unread'}" data-notif="${n.id}" data-link="${esc(n.link || '')}">
            <span class="notif-ico">${icon(NOTIF_ICONS[n.type] || 'spark')}</span>
            <span class="notif-txt"><strong>${esc(n.title)}</strong><span>${esc(n.body)}</span><small>${fmtDate(sqlDate(n.created_at))}</small></span>
          </button></li>`).join('')}</ul>` : '<p class="notif-empty">Zatím žádná oznámení.</p>'}`;
      this.panel.onclick = async (e) => {
        e.stopPropagation();
        if (e.target.closest('[data-notif-all]')) {
          await http('/api/notifications/read', { method: 'POST', body: {} });
          await this.refresh();
          this.close();
          return this.toggle();
        }
        const b = e.target.closest('[data-notif]');
        if (!b) return;
        try { await http('/api/notifications/read', { method: 'POST', body: { id: Number(b.dataset.notif) } }); } catch { /* ignore */ }
        this.close();
        this.refresh();
        if (b.dataset.link) this.acc.go(b.dataset.link);
      };
    } catch (er) {
      this.panel.innerHTML = `<p class="notif-empty">${esc(er.message)}</p>`;
    }
  }
}

class Account {
  constructor() {
    this.view = $('account');
    this.nav = $('cab-nav');
    this.side = $('cab-side');
    this.scrim = $('cab-scrim');
    this.burger = $('cab-burger');
    this.body = $('tab-body');
    this.msg = $('acc-msg');
    this.modal = $('modal-login');
    this.user = null;
    this.tab = null;
    this.groups = [];
    this.cities = [];
    this.scope = null;
    this.pollTimer = null;
    this.otpTimer = null;
    this.auth = { mode: 'login', channel: 'email', step: 'form', identifier: '' };
    this.cal = null;
    this.chatTarget = null;
    this.notifier = new Notifier(this);
  }

  /* žák/rodič, který ještě neuložil anketu: kabinet je zamčený */
  get locked() { return !!this.user && this.user.role === 'student' && !this.user.profile_completed; }

  ok(t) { if (this.msg) { this.msg.className = 'form-msg ok'; this.msg.textContent = t; this.msg.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } }
  err(t) { if (this.msg) { this.msg.className = 'form-msg'; this.msg.textContent = t; this.msg.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } }

  bind(id, fn) {
    $(id)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await fn(Object.fromEntries(new FormData(e.target)), e.target); } catch (er) { this.err(er.message); }
    });
  }

  menu(open) {
    if (this.side) this.side.classList.toggle('open', open);
    if (this.scrim) this.scrim.hidden = !open;
    if (this.burger) this.burger.setAttribute('aria-expanded', String(open));
  }

  async init() {
    $('btn-login')?.addEventListener('click', () => this.openLogin('login'));
    this.modal?.addEventListener('click', (e) => {
      if (e.target === this.modal || e.target.dataset.close !== undefined) this.closeLogin();
    });
    document.addEventListener('click', (e) => { if (e.target.closest('[data-logout]')) this.logout(); });
    this.nav?.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]');
      if (!b) return;
      this.menu(false);
      if (location.hash !== `#/ucet/${b.dataset.tab}`) location.hash = `#/ucet/${b.dataset.tab}`;
    });
    this.burger?.addEventListener('click', () => this.menu(!this.side?.classList.contains('open')));
    this.scrim?.addEventListener('click', () => this.menu(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.menu(false); });
    window.matchMedia('(min-width: 768px)').addEventListener('change', () => this.menu(false));
    window.addEventListener('hashchange', () => this.route());
    
    document.querySelectorAll('[data-home]').forEach((a) => a.addEventListener('click', () => this.menu(false)));
    $('city')?.addEventListener('change', () => {
      lsSet('ss_city', $('city').value);
      if (this.tab === 'courses' && this.user && this.cc) this.renderCourses().catch((er) => this.err(er.message));
    });
    try { this.cities = await API.cities(); } catch { this.cities = []; }
    this.fillCitySelect();

    await this.initDev();
    try { this.setUser(await API.me()); } catch { this.setUser(null); }
    const ret = this.stripeReturnParams();
    this.route();
    if (ret && this.user) await this.finishStripe(ret);
  }

  /* Návrat ze Stripe Checkout: ?stripe_session=cs_… (úspěch) nebo ?stripe_cancel=… (zrušeno) */
  stripeReturnParams() {
    const q = new URLSearchParams(location.search);
    const sid = q.get('stripe_session'), pid = Number(q.get('pay')), cancelled = q.has('stripe_cancel');
    if (!sid && !cancelled) return null;
    history.replaceState(null, '', `${location.pathname}#/ucet/payments`);
    return { sid, pid, cancelled };
  }

  async finishStripe({ sid, pid, cancelled }) {
    const ok = [{ id: 'ok', label: 'Zavřít', cls: 'btn fill primary' }];
    if (cancelled) {
      await this.dialog({ title: 'Platba zrušena', big: true, html: '<p>Platba byla zrušena, nic se nestrhlo. Můžete to zkusit znovu.</p>', actions: ok });
      return;
    }
    let r;
    try { r = await API.verifyStripe(pid, sid); }
    catch (er) { await this.dialog({ title: 'Platbu se nepodařilo ověřit', big: true, html: `<p class="dlg-warn">${esc(er.message)}</p>`, actions: ok }); return; }
    await this.open('payments');
    this.notifier?.refresh();
    await this.dialog(r.paid
      ? { title: 'Platba proběhla úspěšně', big: true, html: '<p>Děkujeme! Stripe potvrdil platbu a doklady mají stav „Zaplaceno“.</p>', actions: ok }
      : { title: 'Platba zatím není dokončena', big: true, html: '<p>Stripe zatím platbu nepotvrdil. Stav se aktualizuje automaticky, zkuste stránku za chvíli obnovit.</p>', actions: ok });
  }

  /* ---------- TEST ROLE (jen když server běží v dev režimu) ----------
     Přihlásí testovací účet: Žák = Petr Svoboda, Učitel = Jan Novák, Administrátor = Test Admin */
  async initDev() {
    const host = $('dev-role');
    if (!host) return;
    // druhé umístění v liště kabinetu: na mobilu je horní lišta webu v kabinetu schovaná, TEST ROLE tedy bydlí tady
    let cabHost = $('dev-role-cab');
    if (!cabHost) {
      cabHost = document.createElement('div');
      cabHost.className = 'dev-role dev-role-cab';
      cabHost.id = 'dev-role-cab';
      cabHost.hidden = true;
      const bell = $('bell-wrap');
      bell?.parentNode.insertBefore(cabHost, bell);
    }
    try { this.dev = (await http('/api/dev/status')).dev; } catch { this.dev = false; }
    if (!this.dev) { host.hidden = true; cabHost.hidden = true; return; }
    const markup = `<label>TEST ROLE
      <select class="dev-role-select" aria-label="Test role">
        <option value="">— vyberte —</option>
        <option value="student">Žák (Petr Svoboda)</option>
        <option value="teacher">Učitel (Jan Novák)</option>
        <option value="admin">Administrátor</option>
      </select></label>`;
    for (const h of [host, cabHost]) {
      h.hidden = false;
      h.innerHTML = markup;
      h.querySelector('select').addEventListener('change', async (e) => {
        if (!e.target.value) return;
        try {
          await API.switchRole(e.target.value);
          clearInterval(this.pollTimer);
          this.tab = null; this.scope = null;
          this.setUser(await API.me());
          this.go('#/ucet');
        } catch (er) { this.err(er.message); this.syncDev(); }
      });
    }
    this.syncDev();
  }

  syncDev() {
    const value = this.user?.is_test ? this.user.role : '';
    document.querySelectorAll('.dev-role-select').forEach((sel) => { sel.value = value; });
  }

  /* Přechod na hash; stejný hash hashchange nevyvolá, proto route() voláme ručně */
  go(hash) { if (location.hash === hash) this.route(); else location.hash = hash; }

  /* Výběr města v záhlaví: naplní se z DB, pokud ho nenaplnil jiný skript */
  fillCitySelect() {
    const sel = $('city');
    if (!sel) return;
    if (!sel.options.length) sel.innerHTML = options(this.cities, 'id', 'name');
    const saved = lsGet('ss_city');
    if (saved && [...sel.options].some((o) => o.value === saved)) sel.value = saved;
    else { const def = [...sel.options].find((o) => o.textContent.trim() === 'Praha'); if (def) sel.value = def.value; }
  }

  /* ID města pro filtr: záhlaví webu má přednost, jinak město z anketky */
  cityId() {
    const sel = $('city');
    const txt = sel?.selectedOptions?.[0]?.textContent.trim();
    const c = sel && this.cities.find((x) => x.name === txt || String(x.id) === sel.value);
    return c?.id || this.user?.city_id || null;
  }

  route() {
    // přihlášený: kořen webu = kabinet; hlavní stránka jen přes ikonu Domů (#/home)
    if (this.user && /^#?\/?$/.test(location.hash)) history.replaceState(null, '', '#/ucet');
    // uvnitř kabinetu se veřejné menu (Hlavní stránka / Obory / Rozvrh / Kontakty) nezobrazuje; domů vede ikona Domů
    const inCab = !!this.user && location.hash.startsWith('#/ucet');
    document.body.classList.toggle('in-cabinet', inCab);
    document.body.classList.toggle('cab-locked', inCab && this.locked);          // CSS: body.in-cabinet .top .menu { display: none !important }
    const pubMenu = $('main-menu');
    if (pubMenu) pubMenu.hidden = inCab;
    const m = location.hash.match(/^#\/ucet(?:\/(\w+))?$/);
    if (!m) {
      if (this.view) this.view.hidden = true;
      clearInterval(this.pollTimer);
      this.menu(false);
      // Úvodní stránka je dostupná i přihlášenému (sekce #/xyz řídí skript hlavního webu)
      if (!location.hash.startsWith('#/')) {
        if ($('home')) $('home').hidden = false;
        if ($('page')) $('page').hidden = true;
      }
      return;
    }
    if (!this.user) {
      if (this.view) this.view.hidden = true;
      this.openLogin();
      return;
    }

    if (this.view) this.view.hidden = false;
    $('home').hidden = true;
    $('page').hidden = true;

    // Zámek: dokud není uložená anketa, existuje jen formulář anketky
    let tab = m[1];
    if (this.locked) {
      tab = 'onboarding';
    } else {
      const allowed = tabIds(this.user.role);
      if (!allowed.includes(tab)) tab = allowed[0] || 'settings';
    }
    this.open(tab);
  }

  /* ---------- Přihlášení / registrace (modal) ---------- */
  openLogin(mode) {
    if (!this.modal) return;
    if (mode) this.auth = { mode, channel: this.auth.channel, step: 'form', identifier: '' };
    this.modal.hidden = false;
    this.renderAuth();
  }

  closeLogin() { clearInterval(this.otpTimer); if (this.modal) this.modal.hidden = true; }

  renderAuth() {
    const box = $('auth-box');
    if (!box) return;
    clearInterval(this.otpTimer);
    const a = this.auth;
    const isEmail = a.channel === 'email';
    const pressed = (v, cur) => `aria-pressed="${v === cur}"`;

    if (a.step === 'otp') {
      box.innerHTML = `
        <h2 id="login-title">Ověření ${isEmail ? 'e-mailu' : 'telefonu'}</h2>
        <p>Poslali jsme 6místný kód na <strong>${esc(a.identifier)}</strong>. Platí 10 minut.</p>
        <form id="otp-form" class="auth-form" novalidate>
          <label>Kód<input name="code" class="otp-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="••••••" required autofocus></label>
          <button class="btn fill" type="submit">Ověřit a vytvořit účet</button>
        </form>
        <div class="auth-links">
          <button type="button" class="link-btn" id="otp-resend" disabled></button>
          <button type="button" class="link-btn" id="otp-back">Změnit údaje</button>
        </div>
        <p class="form-msg" id="login-msg" role="alert"></p>`;
      this.countdown(a.resendIn ?? 60);
      $('otp-back').onclick = () => { this.auth.step = 'form'; this.renderAuth(); };
      $('otp-resend').onclick = () => this.resendOtp();
      $('otp-form').onsubmit = (e) => { e.preventDefault(); this.verifyOtp(e.target.code.value.trim()); };
      return;
    }

    const reg = a.mode === 'register';
    box.innerHTML = `
      <h2 id="login-title">${reg ? 'Registrace' : 'Přihlášení'}</h2>
      <div class="seg auth-seg" role="group" aria-label="Režim">
        <button type="button" data-mode="login" ${pressed('login', a.mode)}>Přihlášení</button>
        <button type="button" data-mode="register" ${pressed('register', a.mode)}>Registrace</button>
      </div>
      <div id="g-btn" class="g-btn"></div>
      <div class="auth-or"><span>nebo</span></div>
      <div class="seg auth-seg" role="group" aria-label="Způsob">
        <button type="button" data-channel="email" ${pressed('email', a.channel)}>E-mail</button>
        <button type="button" data-channel="phone" ${pressed('phone', a.channel)}>Telefon</button>
      </div>
      <form id="auth-form" class="auth-form" novalidate>
        <label>${isEmail ? 'E-mail' : 'Telefonní číslo'}
          <input name="identifier" type="${isEmail ? 'email' : 'tel'}" autocomplete="${isEmail ? 'email' : 'tel'}"
                 placeholder="${isEmail ? 'jmeno@example.cz' : '+420 777 123 456'}" value="${esc(a.identifier)}" required></label>
        <label>Heslo<input name="password" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}"
                 minlength="8" maxlength="72" required>${reg ? '<small class="field-hint">8–72 znaků</small>' : ''}</label>
        <button class="btn fill" type="submit">${reg ? 'Odeslat ověřovací kód' : 'Přihlásit se'}</button>
      </form>
      <p class="form-msg" id="login-msg" role="alert"></p>`;

    box.querySelectorAll('[data-mode]').forEach((b) => b.onclick = () => { this.auth.mode = b.dataset.mode; this.renderAuth(); });
    box.querySelectorAll('[data-channel]').forEach((b) => b.onclick = () => { this.auth.channel = b.dataset.channel; this.auth.identifier = ''; this.renderAuth(); });
    $('auth-form').onsubmit = (e) => { e.preventDefault(); this.submitAuth(e.target); };
    this.renderGoogle();
  }

  renderGoogle() {
    const host = $('g-btn');
    const draw = () => {
      if (!window.google?.accounts) return false;
      if (!this.gInit) {
        google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: (r) => this.onGoogle(r) });
        this.gInit = true;
      }
      google.accounts.id.renderButton(host, { theme: 'outline', size: 'large', text: this.auth.mode === 'register' ? 'signup_with' : 'signin_with', locale: 'cs', width: 280 });
      return true;
    };
    if (draw()) return;
    let tries = 0;
    const iv = setInterval(() => {
      if (!$('g-btn') || draw()) return clearInterval(iv);
      if (++tries > 10) { clearInterval(iv); host.innerHTML = '<p class="hint">Přihlášení přes Google se nepodařilo načíst.</p>'; }
    }, 300);
  }

  authMsg(t, ok = false) { const m = $('login-msg'); if (m) { m.className = 'form-msg' + (ok ? ' ok' : ''); m.textContent = t; } }

  async submitAuth(form) {
    const a = this.auth;
    const body = { channel: a.channel, identifier: form.identifier.value.trim(), password: form.password.value };
    a.identifier = body.identifier;
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      if (a.mode === 'login') {
        await API.login(body);
        await this.afterAuth();
      } else {
        const r = await API.regStart(body);
        a.step = 'otp'; a.resendIn = r.resendIn;
        this.renderAuth();
      }
    } catch (er) {
      this.authMsg(er.message);
      if (er.status === 429 && er.retryAfter && a.mode === 'register') { a.step = 'otp'; a.resendIn = er.retryAfter; this.renderAuth(); }
    } finally { btn.disabled = false; }
  }

  countdown(sec) {
    const btn = $('otp-resend');
    if (!btn) return;
    let left = sec;
    const tick = () => {
      if (!$('otp-resend')) return clearInterval(this.otpTimer);
      btn.disabled = left > 0;
      btn.textContent = left > 0 ? `Odeslat kód znovu za ${left} s` : 'Odeslat kód znovu';
      left--;
      if (left < -1) clearInterval(this.otpTimer);
    };
    tick();
    this.otpTimer = setInterval(tick, 1000);
  }

  async resendOtp() {
    try {
      const r = await API.regResend({ channel: this.auth.channel, identifier: this.auth.identifier });
      clearInterval(this.otpTimer);
      this.countdown(r.resendIn);
      this.authMsg('Nový kód byl odeslán.', true);
    } catch (er) { this.authMsg(er.message); if (er.retryAfter) { clearInterval(this.otpTimer); this.countdown(er.retryAfter); } }
  }

  async verifyOtp(code) {
    if (!/^\d{6}$/.test(code)) return this.authMsg('Zadejte 6místný kód.');
    try {
      await API.regVerify({ channel: this.auth.channel, identifier: this.auth.identifier, code });
      await this.afterAuth();
    } catch (er) { this.authMsg(er.message); }
  }

  async afterAuth() {
    this.closeLogin();
    this.auth = { mode: 'login', channel: this.auth.channel, step: 'form', identifier: '' };
    this.setUser(await API.me());
    if (location.hash.startsWith('#/ucet')) this.route(); else location.hash = '#/ucet';
  }

  async onGoogle({ credential }) {
    try { await API.google(credential); await this.afterAuth(); }
    catch (er) { this.authMsg(er.message); }
  }

  setUser(user) {
    this.user = user;
    document.dispatchEvent(new CustomEvent('ss:user', { detail: user }));   // hlavní web (site.js) podle toho předvyplní věk
    const auth = $('auth');
    if (!user) {
      if (auth) {
        auth.innerHTML = '<button type="button" class="login" id="btn-login">Přihlásit se</button>';
        $('btn-login').addEventListener('click', () => this.openLogin('login'));
      }
      if (this.view) this.view.hidden = true;
      this.renderMainMenu(null);
      this.notifier.stop();
      this.syncDev();
      return;
    }

    const img = user.avatar_url ? `<img src="${esc(user.avatar_url)}" alt="" referrerpolicy="no-referrer">` : '';
    if (auth) auth.innerHTML = `
      <a href="#/home" class="icon-btn" data-home aria-label="Na hlavní stránku" title="Na hlavní stránku">${icon('home')}</a>
      <a href="#/ucet" class="user-chip" title="${esc(ROLE_NAMES[user.role] || '')}">${img}<span class="chip-txt"><span>${esc(user.full_name || user.email || user.phone)}</span><small>${esc(ROLE_NAMES[user.role] || '')}</small></span></a>
      <button type="button" class="icon-btn" data-logout aria-label="Odhlásit se" title="Odhlásit se">${icon('logout')}</button>`;
    this.renderMainMenu(user);
    
    if ($('acc-role')) $('acc-role').textContent = ROLE_NAMES[user.role] || '';
    this.syncDev();

    // avatar v postranním panelu
    const av = $('cab-avatar');
    if (av) av.innerHTML = user.avatar_url
      ? `<img src="${esc(user.avatar_url)}" alt="" referrerpolicy="no-referrer">`
      : esc((user.full_name || user.email || user.phone || '?').trim().charAt(0).toUpperCase());
    if ($('cab-name')) $('cab-name').textContent = user.full_name || user.email || user.phone || '';
    const meBtn = $('cab-me'); if (meBtn) meBtn.innerHTML = $('cab-avatar')?.innerHTML || '';
    this.view?.querySelector('.cab')?.classList.toggle('locked', this.locked);
    if (user.city_id && !lsGet('ss_city')) {
      const sel = $('city'); const c = this.cities.find((x) => x.id === user.city_id);
      if (sel && c) { const o = [...sel.options].find((x) => x.value === String(c.id) || x.textContent.trim() === c.name); if (o) sel.value = o.value; }
    }
    if (this.nav && this.locked) {
      this.nav.innerHTML = '';
    } else if (this.nav && MENU[user.role]) {
      this.nav.innerHTML = MENU[user.role].map(([title, items]) => `
        <div class="cab-group" role="group" aria-label="${esc(title)}">
          <span class="cab-title">${esc(title)}</span>
          ${items.map(([id, ic, label]) => `<button type="button" class="cab-item" data-tab="${id}">${icon(ic)}<span>${label}</span></button>`).join('')}
        </div>`).join('');
    }
    if (this.locked) this.notifier.stop(); else this.notifier.start();
    if (user.role === 'student' && user.profile_completed)
      API.myCourses().then((r) => { this.myGroupIds = new Set(r.map((c) => c.id)); }).catch(() => {});
  }

  async open(tab) {
    this.tab = tab;
    clearInterval(this.pollTimer);
    if (this.body) {
      this.body.onclick = null;
      this.body.onchange = null;
      this.body.oninput = null;
    }
    if (this.msg) {
      this.msg.className = 'form-msg';
      this.msg.textContent = '';
    }
    this.nav?.querySelectorAll('.cab-item[data-tab]').forEach((b) =>
      b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
    
    if ($('acc-title')) $('acc-title').textContent = labelOf(this.user.role, tab);
    window.scrollTo(0, 0);
    if (this.body) this.body.innerHTML = skeletons(2);

    try {
      if (typeof this['show_' + tab] === 'function') {
        await this['show_' + tab]();
      } else {
        throw new Error('Sekce nebyla nalezena.');
      }
    } catch (er) {
      if (er.code === 'PROFILE_REQUIRED') {            // zámek vynucený serverem
        this.setUser(await API.me());
        return this.route();
      }
      if (this.body) this.body.innerHTML = '';
      this.err(er.message);
    }
  }

  /* ---------- Vyskakovací okna (potvrzení, informace, detail lekce) ----------
     Vrací Promise s id zvolené akce, nebo null při zavření (×, Esc, klik mimo okno). */
  dialog({ title, html = '', rule = '', actions = [], big = false }) {
    const host = $('app-dialog'), box = $('app-dialog-box');
    return new Promise((resolve) => {
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
      const done = (v) => {
        host.hidden = true;
        host.onclick = null;
        document.body.classList.remove('no-scroll');
        document.removeEventListener('keydown', onKey, true);
        resolve(v);
      };
      box.innerHTML = `<button type="button" class="modal-x" data-dlg="cancel" aria-label="Zavřít">×</button>
        <h2 id="dlg-title" class="dlg-title${big ? ' big' : ''}">${esc(title)}</h2>
        <div class="dlg-body">${html}</div>
        ${rule ? `<p class="dlg-rule">${esc(rule)}</p>` : ''}
        <div class="dlg-actions">${actions.map((a) => `<button type="button" class="${a.cls || 'btn-sm ghost'}" data-dlg="${a.id}">${esc(a.label)}</button>`).join('')}</div>`;
      host.hidden = false;
      document.body.classList.add('no-scroll');
      host.onclick = (e) => {
        if (e.target === host) return done(null);
        const b = e.target.closest('[data-dlg]');
        if (b) done(b.dataset.dlg === 'cancel' ? null : b.dataset.dlg);
      };
      document.addEventListener('keydown', onKey, true);
      (box.querySelector('.primary') || box.querySelector('.dlg-actions button'))?.focus();
    });
  }

  /* Jednotné potvrzovací okno (náhrada nativního confirm()). Vrací true / false. */
  async confirmDlg({ title, text = '', html = '', yes = 'Potvrdit', no = 'Zrušit', danger = true }) {
    const r = await this.dialog({
      title, big: true,
      html: html || (danger ? `<p class="dlg-warn">${esc(text)}</p>` : `<p>${esc(text)}</p>`),
      actions: [
        { id: 'yes', label: yes, cls: danger ? 'btn-sm danger' : 'btn fill primary' },
        { id: 'no', label: no, cls: danger ? 'btn fill primary' : 'btn-sm ghost' }
      ]
    });
    return r === 'yes';
  }

  async logout() {
    try { await API.logout(); } catch { /* i při chybě sítě odhlásíme lokálně */ }
    clearInterval(this.pollTimer);
    this.notifier?.stop();
    this.tab = null;
    this.menu(false);
    this.setUser(null);
    location.hash = '';
    this.route();
  }

  /* Hlavní menu v záhlaví: host vidí Hlavní stránka, Obory, Kontakty; přihlášený navíc Rozvrh */
  renderMainMenu(user) {
    const nav = $('main-menu');
    if (!nav) return;
    const items = [['#/home', 'Hlavní stránka', true], ['#directions', 'Obory'], ...(user ? [['#/ucet/schedule', 'Rozvrh']] : []), ['#contacts', 'Kontakty']];
    nav.innerHTML = items.map(([href, label, home]) => `<a href="${href}"${home ? ' data-home class="menu-home"' : ''}>${label}</a>`).join('');
    nav.querySelectorAll('[data-home]').forEach((a) => a.addEventListener('click', () => this.menu(false)));
  }

  /* ---------- Rozvrh: interaktivní kalendář (měsíc / týden) ---------- */
  async show_schedule() {
    const { role } = this.user;
    if (!this.cal) this.cal = { view: 'month', anchor: new Date() };
    let head = '';
    if (role === 'teacher' || role === 'admin') {
      const groups = role === 'admin' ? await API.adminGroups() : await API.teacherGroups();
      const intro = role === 'teacher'
        ? `<p class="hint">Klikněte na lekci pro detail nebo přesun. ${RULE_48H}. Pozdější změny provádí administrátor. Mimořádné lekce mimo pravidelný rozvrh přidáte níže.</p>` : '';
      head = intro + (groups.length ? `<details class="panel cal-add"><summary>${role === 'teacher' ? 'Přidat mimořádnou / nestandardní lekci' : 'Přidat lekci do rozvrhu'}</summary>
        <form id="lesson-form"><div class="form-row">
        <label>Skupina<select name="group_id" required>${options(groups, 'id', 'title')}</select></label>
        <label>Začátek<input type="datetime-local" name="starts_at" required></label>
        <label>Konec<input type="datetime-local" name="ends_at" required></label>
        <label>Učebna<input name="room" maxlength="20"></label>
        <label>Online odkaz<input name="online_url" type="url" placeholder="https://…"></label>
        <button class="btn fill" type="submit">Přidat lekci</button></div></form></details>`
        : '<p class="hint">Nemáte přiřazenou žádnou skupinu, lekce zatím nelze přidávat.</p>');
    }
    this.body.innerHTML = `${role === 'student' ? '<div id="next-lesson-host"></div>' : ''}${head}<div class="cal" id="cal"></div>`;
    this.bind('lesson-form', async (f, form) => {
      if (!f.starts_at || !f.ends_at) throw new Error('Vyplňte začátek a konec lekce.');
      const body = { group_id: Number(f.group_id), starts_at: new Date(f.starts_at).toISOString(), ends_at: new Date(f.ends_at).toISOString(),
        room: f.room.trim(), online_url: f.online_url.trim() };
      const r = await (role === 'teacher' ? API.addExtraLesson : API.addLesson)(body);
      form.reset();
      await this.drawCalendar();
      this.ok(role === 'teacher' ? `Mimořádná lekce byla přidána${r.notified ? `, upozorněno žáků: ${r.notified}` : ''}.` : 'Lekce byla přidána.');
    });
    this.body.onclick = async (e) => {
      const more = e.target.closest('[data-nl-more]');
      if (more) {
        const panel = $('nl-more');
        const open = !panel.classList.contains('open');
        panel.classList.toggle('open', open);
        more.setAttribute('aria-expanded', String(open));
        return;
      }
      const ex = e.target.closest('[data-excuse]');
      const unex = e.target.closest('[data-unexcuse]');
      if (ex) return this.excuseLesson(Number(ex.dataset.excuse)).catch((er) => this.err(er.message));
      if (unex) return this.unexcuseLesson(Number(unex.dataset.unexcuse)).catch((er) => this.err(er.message));
      const c = this.cal;
      const nav = e.target.closest('[data-cal-nav]');
      const view = e.target.closest('[data-cal-view]');
      const day = e.target.closest('[data-cal-day]');
      const ev = e.target.closest('[data-ev]');
      if (nav) {
        const n = Number(nav.dataset.calNav);
        if (c.view === 'week') c.anchor = addDays(c.anchor, 7 * n);
        else c.anchor = new Date(c.anchor.getFullYear(), c.anchor.getMonth() + n, 1);
      } else if (view) c.view = view.dataset.calView;
      else if (e.target.closest('[data-cal-today]')) c.anchor = new Date();
      else if (day) { c.anchor = new Date(`${day.dataset.calDay}T12:00:00`); c.view = 'week'; }
      else if (ev) return this.openEvent(this.calEvents.get(ev.dataset.ev));
      else return;
      try { await this.drawCalendar(); } catch (er) { this.err(er.message); }
    };
    if (role === 'student') this.drawNextLesson();      // karta se dočte souběžně s kalendářem
    await this.drawCalendar();
  }

  /* ---------- Akcentní karta „Nejbližší lekce“: klidný štítek místo odpočtu, další dnešní lekce v rozbalovací části ---------- */
  async drawNextLesson() {
    const host = $('next-lesson-host');
    if (!host) return;
    const now = Date.now();
    let list;
    try { list = await API.schedule(new Date(now - 3 * 36e5).toISOString(), new Date(now + 90 * 864e5).toISOString()); } catch { return; }
    const ev = list.find((e) => new Date(e.ends_at) > now) || null;
    const h = $('next-lesson-host');
    if (!h) return;                                           // mezitím se přepnula záložka
    this.nextEv = ev;
    this.nextRest = ev ? list.filter((e) => e.id !== ev.id && new Date(e.ends_at) > now && dayKey(e.starts_at) === dayKey(ev.starts_at)) : [];
    h.innerHTML = ev ? this.nextLessonHtml(ev)
      : '<section class="nl-card nl-empty"><div><small class="nl-kicker">Nejbližší lekce</small><h2>Žádné nadcházející lekce</h2><p class="nl-meta">Jakmile bude v rozvrhu nová lekce, uvidíte ji tady.</p></div></section>';
    if (ev) this.startCountdown();
  }

  /* „Dnes v 21:30“ / „Za 45 min“ / „Zítra v 08:00“ / datum */
  whenLabel(ev) {
    const now = new Date(), s = new Date(ev.starts_at), e = new Date(ev.ends_at);
    if (now >= s && now < e) return { txt: 'Právě probíhá', live: true };
    const min = Math.max(1, Math.round((s - now) / 60000));
    if (min < 180) return { txt: min < 60 ? `Za ${min} min` : `Za ${Math.floor(min / 60)} h ${min % 60} min` };
    if (dayKey(s) === dayKey(now)) return { txt: `Dnes v ${hm(s)}` };
    if (dayKey(s) === dayKey(addDays(now, 1))) return { txt: `Zítra v ${hm(s)}` };
    return { txt: `${new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' }).format(s)} v ${hm(s)}` };
  }

  placeShort(ev) {
    return ev.format === 'online' || ev.online_url ? `${icon('globe')}Online` : `${icon('pin')}${ev.room ? `Učebna ${esc(ev.room)}` : 'Učebna bude upřesněna'}${ev.city_name ? `, ${esc(ev.city_name)}` : ''}`;
  }

  nextLessonHtml(ev) {
    const started = new Date(ev.starts_at) <= new Date();
    const excused = ev.my_status === 'excused';
    const online = ev.online_url && isHttpUrl(ev.online_url);
    const join = online ? `<a class="btn join-btn" href="${esc(ev.online_url)}" target="_blank" rel="noopener">Připojit se do online třídy</a>` : '';
    let excuse = '';
    if (!started) excuse = excused
      ? `<span class="joined-plate" role="status">Omluveno předem</span><button type="button" class="btn-sm ghost" data-unexcuse="${ev.id}">Zrušit omluvu</button>`
      : `<button type="button" class="btn-sm ghost" data-excuse="${ev.id}">Omluvit se z lekce</button>`;
    const w = this.whenLabel(ev);
    const rest = this.nextRest || [];
    const today = dayKey(ev.starts_at) === dayKey(new Date());
    const lekce = (n) => (n >= 5 ? 'lekcí' : 'lekce');
    const moreBtn = rest.length ? `<button type="button" class="nl-more-btn" data-nl-more aria-expanded="false" aria-controls="nl-more">+ další ${rest.length} ${lekce(rest.length)} ${today ? 'dnes' : 'ten den'}<span aria-hidden="true"> ▾</span></button>` : '';
    const morePanel = rest.length ? `<div class="nl-more" id="nl-more"><div><ul class="nl-list">${rest.map((r) => `<li>
        <strong>${hm(r.starts_at)}–${hm(r.ends_at)}</strong><span class="nl-li-name">${esc(r.subject)} – ${esc(r.group_title)}</span>
        <span class="nl-li-place">${this.placeShort(r)}</span>${r.online_url && isHttpUrl(r.online_url) ? `<a class="nl-li-join" href="${esc(r.online_url)}" target="_blank" rel="noopener">Připojit se</a>` : ''}</li>`).join('')}</ul></div></div>` : '';
    return `<section class="nl-card" data-start="${esc(ev.starts_at)}" data-end="${esc(ev.ends_at)}">
      <div class="nl-main">
        <small class="nl-kicker">Nejbližší lekce</small>
        <h2>${esc(ev.subject)} – ${esc(ev.group_title)}</h2>
        <p class="nl-meta"><span>${icon('calendar')}${esc(slotText(ev.starts_at, ev.ends_at))}</span>
          <span>${icon('user')}${esc(ev.teacher_name || 'Lektor bude upřesněn')}</span><span>${this.placeShort(ev)}</span></p>
      </div>
      <div class="nl-side"><span class="nl-when${w.live ? ' live' : ''}" id="nl-count">${w.txt}</span>${moreBtn}<div class="nl-actions">${join}${excuse}</div></div>
      ${morePanel}
    </section>`;
  }

  /* Štítek se jen jednou za půl minuty přepočítá (žádné tikání sekund) */
  startCountdown() {
    clearInterval(this.pollTimer);
    const card = $('nl-count')?.closest('[data-start]');
    if (!card) return;
    const ev = { starts_at: card.dataset.start, ends_at: card.dataset.end };
    const tick = () => {
      const el = $('nl-count');
      if (!el) return clearInterval(this.pollTimer);
      if (Date.now() >= +new Date(ev.ends_at)) { clearInterval(this.pollTimer); this.drawNextLesson(); return; }
      const w = this.whenLabel(ev);
      el.textContent = w.txt;
      el.classList.toggle('live', !!w.live);
    };
    this.pollTimer = setInterval(tick, 30000);
  }

  async excuseLesson(id) {
    const ev = this.nextEv?.id === id ? this.nextEv : this.calEvents?.get(String(id));
    if (!ev) return;
    const r = await this.dialog({
      title: 'Omluvit se z lekce', big: true,
      html: `<p class="dlg-sub">${esc(ev.subject)} – ${esc(ev.group_title)}</p>
        <p>${esc(slotText(ev.starts_at, ev.ends_at))}</p>
        <p class="hint">Lektor${ev.teacher_name ? ` ${esc(ev.teacher_name)}` : ''} dostane upozornění a v docházce se lekce označí jako omluvená.</p>
        <label>Důvod (nepovinné)<input id="excuse-reason" maxlength="200" autocomplete="off"></label>`,
      actions: [{ id: 'yes', label: 'Odeslat omluvu', cls: 'btn fill primary' }, { id: 'no', label: 'Zpět' }]
    });
    if (r !== 'yes') return;
    const reason = $('excuse-reason')?.value.trim() || '';
    await API.excuse(id, { reason });
    this.ok('Omluva byla odeslána, lektor byl upozorněn.');
    await Promise.all([this.drawNextLesson(), this.drawCalendar()]);
  }

  async unexcuseLesson(id) {
    const ok = await this.confirmDlg({ title: 'Zrušit omluvu', text: 'Opravdu chcete omluvu z této lekce zrušit? Lektor dostane upozornění.', yes: 'Ano, zrušit omluvu', no: 'Ponechat', danger: false });
    if (!ok) return;
    await API.unexcuse(id);
    this.ok('Omluva byla zrušena.');
    await Promise.all([this.drawNextLesson(), this.drawCalendar()]);
  }

  async drawCalendar() {
    const c = this.cal, r = calRange(c);
    const events = await API.schedule(r.from.toISOString(), r.to.toISOString());
    this.calEvents = new Map(events.map((e) => [String(e.id), e]));
    const byDay = new Map();
    for (const e of events) { const k = dayKey(e.starts_at); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
    const host = $('cal');
    if (!host) return;
    host.innerHTML = `
      <div class="cal-bar">
        <div class="cal-nav">
          <button type="button" class="btn-sm ghost" data-cal-today>Dnes</button>
          <button type="button" class="icon-btn" data-cal-nav="-1" aria-label="Předchozí">${icon('left')}</button>
          <button type="button" class="icon-btn" data-cal-nav="1" aria-label="Další">${icon('right')}</button>
          <h2 class="cal-title" aria-live="polite">${esc(calTitle(c, r))}</h2>
        </div>
        <div class="seg" role="group" aria-label="Zobrazení kalendáře">
          <button type="button" data-cal-view="month" aria-pressed="${c.view === 'month'}">Měsíc</button>
          <button type="button" data-cal-view="week" aria-pressed="${c.view === 'week'}">Týden</button>
        </div>
      </div>
      ${c.view === 'month' ? this.calMonthHtml(r, byDay) : this.calWeekHtml(r, byDay)}
      <p class="cal-legend"><span class="lg onsite"></span>Prezenčně <span class="lg online"></span>Online <span class="lg past"></span>Proběhlo</p>
      ${events.length ? '' : '<p class="hint">V tomto období nejsou žádné lekce.</p>'}`;
    if (c.view === 'week') {
      const sc = host.querySelector('.cal-week-scroll');
      if (sc) sc.scrollTop = Math.max(0, (new Date().getHours() - CAL_H0 - 1) * CAL_HOUR_PX);
    }
  }

  evClass(e) {
    return `${e.online_url || e.format === 'online' ? 'online' : 'onsite'}${new Date(e.ends_at) < new Date() ? ' past' : ''}`;
  }

  calMonthHtml(r, byDay) {
    const month = this.cal.anchor.getMonth(), todayKey = dayKey(new Date());
    return `<div class="cal-month" role="grid">
      ${WEEKDAYS.map((d) => `<div class="cal-wdh" role="columnheader">${d}</div>`).join('')}
      ${r.days.map((d) => {
        const k = dayKey(d), evs = byDay.get(k) || [];
        return `<div class="cal-cell${d.getMonth() !== month ? ' other' : ''}${k === todayKey ? ' today' : ''}" role="gridcell">
          <button type="button" class="cal-d" data-cal-day="${k}" aria-label="Týden dne ${d.getDate()}. ${d.getMonth() + 1}.">${d.getDate()}</button>
          ${evs.slice(0, 3).map((e) => `<button type="button" class="cal-ev ${this.evClass(e)}" data-ev="${e.id}" title="${esc(`${e.subject} – ${e.group_title}`)}"><b>${hm(e.starts_at)}</b> ${esc(e.subject)}</button>`).join('')}
          ${evs.length > 3 ? `<button type="button" class="cal-more" data-cal-day="${k}">+${evs.length - 3} dalších</button>` : ''}
        </div>`;
      }).join('')}
    </div>`;
  }

  calWeekHtml(r, byDay) {
    const todayKey = dayKey(new Date()), total = (CAL_H1 - CAL_H0) * CAL_HOUR_PX;
    const hours = Array.from({ length: CAL_H1 - CAL_H0 }, (_, i) => `<span style="top:${i * CAL_HOUR_PX}px">${String(CAL_H0 + i).padStart(2, '0')}:00</span>`).join('');
    const mins = (d) => new Date(d).getHours() * 60 + new Date(d).getMinutes();
    const cols = r.days.map((d) => {
      const k = dayKey(d), lay = layoutDay(byDay.get(k) || []);
      const now = new Date();
      const nowLine = k === todayKey && now.getHours() >= CAL_H0 && now.getHours() < CAL_H1
        ? `<div class="cal-now" style="top:${((mins(now) - CAL_H0 * 60) / 60) * CAL_HOUR_PX}px"></div>` : '';
      const evs = lay.items.map(({ e, lane }) => {
        const startMin = Math.max(CAL_H0 * 60, Math.min(mins(e.starts_at), CAL_H1 * 60 - 30));
        const endMin = Math.min(CAL_H1 * 60, Math.max(mins(e.ends_at), startMin + 30));
        const top = ((startMin - CAL_H0 * 60) / 60) * CAL_HOUR_PX;
        const h = Math.max(24, ((endMin - startMin) / 60) * CAL_HOUR_PX - 2);
        const w = 100 / lay.n;
        return `<button type="button" class="cal-wev ${this.evClass(e)}" data-ev="${e.id}" style="top:${top}px;height:${h}px;left:${lane * w}%;width:calc(${w}% - 2px)">
          <b>${hm(e.starts_at)}–${hm(e.ends_at)}</b><span>${esc(e.subject)}</span>${h > 52 ? `<small>${esc(e.group_title)}</small>` : ''}</button>`;
      }).join('');
      return `<div class="cal-col${k === todayKey ? ' today' : ''}" style="height:${total}px">${nowLine}${evs}</div>`;
    }).join('');
    return `<div class="cal-week">
      <div class="cal-w-head"><span></span>${r.days.map((d, i) => `<div class="cal-wd${dayKey(d) === todayKey ? ' today' : ''}"><small>${WEEKDAYS[i]}</small><strong>${d.getDate()}</strong></div>`).join('')}</div>
      <div class="cal-week-scroll"><div class="cal-w-body"><div class="cal-hours" style="height:${total}px">${hours}</div>${cols}</div></div>
    </div>`;
  }

  /* Detail lekce; učitel a admin ji mohou přesunout (učitel nejpozději 48 h předem) */
  async openEvent(ev) {
    if (!ev) return;
    const role = this.user.role;
    const canEdit = role !== 'student';
    const locked = role === 'teacher' && isLocked(ev.starts_at);
    const place = ev.online_url && isHttpUrl(ev.online_url)
      ? `<a href="${esc(ev.online_url)}" target="_blank" rel="noopener">Připojit se k výuce (online)</a>`
      : ev.room ? `Učebna ${esc(ev.room)}${ev.city_name ? `, ${esc(ev.city_name)}` : ''}` : (ev.format === 'online' ? 'Online – odkaz bude doplněn' : 'Učebna bude upřesněna');
    const edit = !canEdit ? '' : `<div class="ev-edit"><h3>Přesunout lekci</h3>
      ${locked ? `<p class="lock-note">${esc(RULE_48H)}. Kontaktujte administrátora.</p>`
        : `<label>Nový začátek<input type="datetime-local" id="ev-start" value="${toLocalInput(ev.starts_at)}"></label>
           ${role === 'admin' ? `<label>Učebna<input id="ev-room" maxlength="20" value="${esc(ev.room || '')}"></label>
           <label>Online odkaz<input id="ev-url" type="url" value="${esc(ev.online_url || '')}" placeholder="https://…"></label>` : ''}`}</div>`;
    const r = await this.dialog({
      title: `${ev.subject} – ${ev.group_title}`,
      html: `<dl class="ev-dl">
        <dt>Termín</dt><dd>${esc(slotText(ev.starts_at, ev.ends_at))}</dd>
        <dt>Místo</dt><dd>${place}</dd>
        <dt>Lektor</dt><dd>${esc(ev.teacher_name || 'bude upřesněn')}</dd>
        <dt>Formát</dt><dd>${ev.format === 'online' ? 'Online' : 'Prezenčně'} · ${ev.kind === 'solo' ? '1-na-1' : 'Skupina'}</dd>${ev.is_extra ? '<dt>Typ</dt><dd>Mimořádná lekce</dd>' : ''}${ev.my_status === 'excused' ? '<dt>Docházka</dt><dd>Omluveno předem</dd>' : ''}</dl>${edit}`,
      actions: [...(canEdit && !locked ? [{ id: 'save', label: 'Přesunout lekci', cls: 'btn fill primary' }] : []), ...(role === 'student' && new Date(ev.starts_at) > new Date() && ev.my_status !== 'excused' ? [{ id: 'excuse', label: 'Omluvit se z lekce', cls: 'btn-sm' }] : []), { id: 'close', label: 'Zavřít' }]
    });
    if (r === 'excuse') return this.excuseLesson(ev.id).catch((er) => this.err(er.message));
    if (r !== 'save') return;

    const val = $('ev-start')?.value;
    if (!val) return this.err('Zadejte nový začátek lekce.');
    const start = new Date(val);
    const len = new Date(ev.ends_at) - new Date(ev.starts_at);
    if (role === 'teacher' && start - Date.now() < LOCK_MS) {
      await this.dialog({ title: 'Rozvrh nelze změnit', big: true, html: '<p>Nový termín musí být alespoň 48 hodin v budoucnu.</p>', rule: RULE_48H, actions: [{ id: 'ok', label: 'Rozumím', cls: 'btn fill primary' }] });
      return this.openEvent(ev);
    }
    const body = { starts_at: start.toISOString(), ends_at: new Date(+start + len).toISOString() };
    if (role === 'admin') { body.room = $('ev-room').value.trim(); body.online_url = $('ev-url').value.trim(); }

    // 1) pop-up: na jaký termín se lekce posouvá
    const sure = await this.dialog({
      title: 'Potvrďte přesun lekce', big: true,
      html: `<p class="dlg-sub">${esc(ev.subject)} – ${esc(ev.group_title)}</p>
        <div class="move-box"><div><small>Původní termín</small><strong>${esc(slotText(ev.starts_at, ev.ends_at))}</strong></div>
          <span class="move-arrow" aria-hidden="true">→</span>
          <div><small>Nový termín</small><strong>${esc(slotText(body.starts_at, body.ends_at))}</strong></div></div>
        <p class="hint">Žáci skupiny dostanou upozornění.</p>`,
      rule: RULE_48H,
      actions: [{ id: 'yes', label: 'Potvrdit přesun', cls: 'btn fill primary' }, { id: 'no', label: 'Zpět' }]
    });
    if (sure !== 'yes') return this.openEvent(ev);

    // 2) uložení + potvrzení s podrobnostmi
    try {
      const res = await API.moveLesson(ev.id, body);
      await this.dialog({
        title: 'Rozvrh byl změněn', big: true,
        html: `<p class="dlg-sub">${esc(ev.subject)} – ${esc(ev.group_title)}</p>
          <div class="move-box done"><div><small>Původně</small><strong>${esc(slotText(ev.starts_at, ev.ends_at))}</strong></div>
            <span class="move-arrow" aria-hidden="true">→</span>
            <div><small>Nově</small><strong>${esc(slotText(body.starts_at, body.ends_at))}</strong></div></div>
          <p class="hint">${res.notified ? `Upozornění odesláno žákům: ${res.notified}.` : 'Ve skupině zatím nejsou žádní žáci k upozornění.'}</p>`,
        rule: RULE_48H,
        actions: [{ id: 'ok', label: 'Hotovo', cls: 'btn fill primary' }]
      });
      await this.drawCalendar();
    } catch (er) { this.err(er.message); }
  }

  /* ---------- Platby (testovací režim) ---------- */
  async show_payments() {
    const p = await API.payments();
    this.payDue = p.due;
    const month = new Intl.DateTimeFormat('cs-CZ', { month: 'long', year: 'numeric' });
    const per = (x) => month.format(new Date(`${x}-01T12:00:00`));
    const st = (s) => s === 'paid' ? '<span class="badge free">Zaplaceno</span>'
      : s === 'pending' ? '<span class="badge soon">Čeká na ověření</span>' : '<span class="badge few">Ke zaplacení</span>';
    const due = p.due.length ? `
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Doklad</th><th>Kurz</th><th>Období</th><th>Částka</th><th>Stav</th><th></th></tr></thead><tbody>
      ${p.due.map((r) => `<tr><td>${esc(r.invoice)}</td><td>${esc(r.title)}</td><td>${esc(per(r.period))}</td><td>${czk.format(r.amount)} Kč</td><td>${st(r.status)}</td>
        <td><button type="button" class="btn-sm ghost" data-pay-one="${r.id}">Zaplatit</button></td></tr>`).join('')}
      </tbody></table></div>
      <div class="pay-total"><strong>Celkem k úhradě: ${czk.format(p.total_due)} Kč</strong>
        <button type="button" class="btn fill" data-pay>Zaplatit vše</button></div>`
      : '<p class="empty">Žádné doklady k úhradě. Všechny aktivní kurzy jsou zaplacené nebo čekají na ověření.</p>';
    const pend = p.pending.length ? `<div class="panel pay-panel"><h2>Čeká na ověření</h2>
      <p class="hint">Odeslaný převod potvrdí administrátor po připsání platby na účet.</p>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Doklad</th><th>Kurz</th><th>Období</th><th>Částka</th><th>Var. symbol</th><th>Stav</th></tr></thead><tbody>
      ${p.pending.map((r) => `<tr><td>${esc(r.invoice)}</td><td>${esc(r.title)}</td><td>${esc(per(r.period))}</td><td>${czk.format(r.amount)} Kč</td><td>${esc(r.vs || '')}</td><td>${st(r.status)}</td></tr>`).join('')}
      </tbody></table></div></div>` : '';
    const hist = p.history.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Datum platby</th><th>Doklad</th><th>Kurz</th><th>Období</th><th>Částka</th><th>Způsob</th><th>Stav</th></tr></thead><tbody>
      ${p.history.map((r) => `<tr><td>${fmtDate(sqlDate(r.paid_at))}</td><td>${esc(r.invoice)}</td><td>${esc(r.title)}</td><td>${esc(per(r.period))}</td><td>${czk.format(r.amount)} Kč</td><td>${esc(PAY_LABELS[r.method] || '—')}</td><td>${st(r.status)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="hint">Zatím žádné transakce.</p>';
    this.body.innerHTML = `
      <div class="panel pay-panel"><h2>Faktura k úhradě – ${esc(per(p.period))}</h2>${due}</div>
      ${pend}
      <div class="panel pay-panel"><h2>Historie transakcí</h2>${hist}</div>`;
    this.body.onclick = (e) => {
      const one = e.target.closest('[data-pay-one]');
      if (one) return this.openCheckout([Number(one.dataset.payOne)]);
      if (e.target.closest('[data-pay]')) return this.openCheckout(null);
    };
  }

  /* Okno platby: Online platba (Stripe Checkout: Google Pay, Apple Pay, karta) nebo bankovní převod s QR kódem (SPAYD) */
  async openCheckout(ids) {
    const rows = (this.payDue || []).filter((r) => !ids || ids.includes(r.id));
    if (!rows.length) return;
    const total = rows.reduce((sum, r) => sum + r.amount, 0);
    const money = `${czk.format(total)} Kč`;
    const primary = rows[0].id, idList = rows.map((r) => r.id);
    const month = new Intl.DateTimeFormat('cs-CZ', { month: 'long', year: 'numeric' });
    const per = (x) => month.format(new Date(`${x}-01T12:00:00`));
    const stt = { method: 'online', busy: false, bank: null, bankErr: '' };
    let outcome = '';

    const panelHtml = () => {
      if (stt.method === 'online') return `<p class="co-note">Budete přesměrováni na zabezpečenou platební stránku Stripe. Zaplatit můžete kartou, přes Google Pay nebo Apple Pay (podle vašeho zařízení a prohlížeče).</p>
        <button type="button" class="co-pay" data-go-stripe aria-label="Zaplatit ${money} online"><span class="co-gp">Zaplatit online</span><em>${money}</em></button>`;
      if (!stt.bank) return stt.bankErr
        ? '<p class="co-note">QR kód se nepodařilo načíst.</p>'
        : '<div class="co-proc" role="status"><span class="co-spin" aria-hidden="true"></span><p>Připravuji QR kód…</p></div>';
      const b = stt.bank;
      let qr;
      try { qr = qrSvg(b.spayd); } catch { qr = '<p class="hint">QR kód se nepodařilo vytvořit, použijte údaje k převodu.</p>'; }
      return `<div class="co-qr-wrap"><div class="co-qr-box">${qr}</div>
        <dl class="co-bank"><dt>Příjemce</dt><dd>${esc(b.holder)}</dd><dt>Číslo účtu</dt><dd>${esc(b.account)}</dd>
          <dt>IBAN</dt><dd>${esc(String(b.iban).replace(/(.{4})/g, '$1 ').trim())}</dd><dt>Variabilní symbol</dt><dd>${esc(b.vs)}</dd><dt>Částka</dt><dd>${czk.format(b.amount)} Kč</dd></dl></div>
        ${b.demo ? '<p class="co-note warn">Demo účet: skutečné údaje nastavte v .env (PAY_IBAN, PAY_ACCOUNT, PAY_HOLDER).</p>' : ''}
        <p class="co-note">Naskenujte QR kód v bankovní aplikaci (standard QR platba) nebo zadejte údaje ručně. Po odeslání převodu potvrďte tlačítkem níže, platba pak čeká na ověření administrátorem.</p>
        <button type="button" class="btn fill co-submit" data-confirm-transfer>Potvrdit odeslání platby</button>`;
    };
    const bodyHtml = () => `
      <div class="co-sum"><ul class="co-lines">${rows.map((r) => `<li><span>${esc(r.title)}<small>${esc(per(r.period))}</small></span><strong>${czk.format(r.amount)} Kč</strong></li>`).join('')}</ul>
        <div class="co-total"><span>Celkem k úhradě</span><strong>${money}</strong></div></div>
      <div class="co-methods" role="radiogroup" aria-label="Způsob platby">
        ${[['online', 'Online platba', 'Google Pay, Apple Pay, karta'], ['qr', 'Bankovní převod', 'QR platba (SPAYD)']].map(([v, t, sub]) =>
          `<button type="button" class="co-m${v === stt.method ? ' on' : ''}" data-method="${v}" role="radio" aria-checked="${v === stt.method}"><strong>${t}</strong><small>${sub}</small></button>`).join('')}
      </div>
      <div class="co-panel" id="co-panel">${panelHtml()}</div>
      <p class="form-msg" id="co-msg" role="alert"></p>`;

    const dlg = this.dialog({ title: 'Platba', html: '<div class="co" id="co-body"></div>', actions: [{ id: 'cancel', label: 'Zrušit' }] });
    const box = $('app-dialog-box');
    const render = () => { $('co-body').innerHTML = bodyHtml(); };
    const setMsg = (t) => { const m = $('co-msg'); if (m) m.textContent = t; };
    const busy = (text) => {
      stt.busy = true; box.classList.add('co-busy');
      $('co-body').innerHTML = `<div class="co-proc" role="status"><span class="co-spin" aria-hidden="true"></span><strong>${text}</strong><p>Prosím nezavírejte okno.</p></div>`;
    };
    const idle = (msg) => { stt.busy = false; box.classList.remove('co-busy'); render(); setMsg(msg); };
    render();

    const loadBank = async () => {
      try { stt.bank = await API.bankTransfer(primary, { ids: idList }); } catch (er) { stt.bankErr = er.message; }
      if (stt.method === 'qr' && !stt.busy && $('co-panel')) { render(); if (stt.bankErr) setMsg(stt.bankErr); }
    };

    box.onclick = async (e) => {
      if (stt.busy) return;
      const mt = e.target.closest('[data-method]');
      if (mt) {
        stt.method = mt.dataset.method;
        render();
        if (stt.method === 'qr' && !stt.bank && !stt.bankErr) loadBank();
        return;
      }
      if (e.target.closest('[data-go-stripe]')) {
        busy('Přesměrování na platební stránku Stripe…');
        try { const r = await API.checkoutSession(primary, { ids: idList }); location.href = r.url; }
        catch (er) { idle(er.message); }
        return;
      }
      if (e.target.closest('[data-confirm-transfer]')) {
        busy('Odesílám potvrzení platby…');
        try {
          await API.confirmTransfer(primary, { ids: idList });
          outcome = 'pending';
          $('co-body').innerHTML = `<div class="co-done" role="status"><svg class="co-check" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l8 8 14-16"/></svg>
            <h3>Potvrzení odesláno</h3><p>Platba ${money} čeká na ověření administrátorem.</p>
            <p class="hint">Jakmile převod ověříme, stav dokladů se změní na „Zaplaceno“ a dostanete oznámení.</p></div>`;
          $('dlg-title').textContent = 'Děkujeme';
          box.classList.remove('co-busy'); stt.busy = false;
          const act = box.querySelector('.dlg-actions');
          act.innerHTML = '<button type="button" class="btn fill primary" data-dlg="ok">Zavřít</button>';
          act.querySelector('button').focus();
        } catch (er) { idle(er.message); }
      }
    };

    await dlg;
    box.onclick = null;
    box.classList.remove('co-busy');
    await this.show_payments();
    this.notifier?.refresh();
    if (outcome === 'pending') this.ok('Potvrzení odeslání platby bylo zaznamenáno. Platba čeká na ověření administrátorem.');
  }

  /* Admin: ověření převodů (stav „čeká na ověření“) */
  async show_payadmin() {
    const { batches } = await API.adminPayments();
    const month = new Intl.DateTimeFormat('cs-CZ', { month: 'long', year: 'numeric' });
    const per = (x) => month.format(new Date(`${x}-01T12:00:00`));
    this.body.innerHTML = batches.length ? `<p class="hint">Převody, které žáci označili jako odeslané. Potvrďte je po připsání platby na účet (variabilní symbol musí sedět).</p>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Žák</th><th>Doklady</th><th>Var. symbol</th><th>Odesláno</th><th>Celkem</th><th></th></tr></thead><tbody>
      ${batches.map((b) => `<tr><td><strong>${esc(b.student)}</strong><br><small class="muted-s">${esc(b.email || '')}</small></td>
        <td><ul style="margin:0;padding:0;list-style:none;font-size:.88rem">${b.items.map((i) => `<li>${esc(i.title)} <span class="muted-s">(${esc(per(i.period))}, ${czk.format(i.amount)} Kč)</span></li>`).join('')}</ul></td>
        <td>${esc(b.vs || '')}</td><td>${fmtDate(sqlDate(b.submitted_at))}</td><td><strong>${czk.format(b.total)} Kč</strong></td>
        <td><div class="row-actions"><button type="button" class="btn-sm" data-approve="${b.id}" data-name="${esc(b.student)}" data-total="${b.total}">Potvrdit přijetí</button>
          <button type="button" class="btn-sm ghost danger" data-reject="${b.id}" data-name="${esc(b.student)}">Zamítnout</button></div></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">Žádné platby nečekají na ověření.</p>';
    this.body.onclick = async (e) => {
      const a = e.target.closest('[data-approve]'), r = e.target.closest('[data-reject]');
      if (!a && !r) return;
      const el = a || r;
      const yes = await this.confirmDlg(a
        ? { title: 'Potvrdit přijetí platby', text: `Potvrdit, že platba ${czk.format(Number(a.dataset.total))} Kč od žáka ${a.dataset.name} dorazila na účet?`, yes: 'Ano, potvrdit', danger: false }
        : { title: 'Zamítnout platbu', text: `Zamítnout převod od žáka ${r.dataset.name}? Doklady budou opět ke zaplacení.`, yes: 'Ano, zamítnout' });
      if (!yes) return;
      try {
        a ? await API.approvePay(el.dataset.approve) : await API.rejectPay(el.dataset.reject);
        await this.show_payadmin();
        this.ok(a ? 'Platba byla potvrzena.' : 'Platba byla zamítnuta.');
      } catch (er) { this.err(er.message); }
    };
  }

  async show_materials() {
    const { role } = this.user;
    const items = await API.materials();
    let form = '';
    if (role === 'teacher') {
      this.groups = await API.teacherGroups();
      form = this.groups.length ? `<form class="panel" id="mat-form"><h2>Přidat materiál</h2><div class="form-row">
        <label>Skupina<select name="group_id" required>${options(this.groups, 'id', 'title')}</select></label>
        <label>Název<input name="title" required maxlength="120"></label>
        <label>Typ<select name="kind"><option value="pdf">PDF / prezentace</option><option value="link">Odkaz</option><option value="video">Video</option><option value="homework">Domácí úkol</option></select></label>
        <label>Odkaz (URL)<input name="url" type="url" required placeholder="https://…"></label>
        <button class="btn fill" type="submit">Přidat</button></div></form>`
        : '<p class="hint">Nemáte přiřazenou žádnou skupinu, materiály zatím nelze přidávat.</p>';
    }
    if (!this.mat) this.mat = { q: '', kind: 'all', subject: 'all' };
    const subjects = [...new Set(items.map((m) => m.subject))].sort((a, b) => COLL.compare(a, b));
    if (this.mat.subject !== 'all' && !subjects.includes(this.mat.subject)) this.mat.subject = 'all';
    this.matManage = role !== 'student';
    this.matItems = items.map((m) => ({ m, search: norm(`${m.title} ${m.subject} ${m.group_title || ''} ${MAT_KINDS[m.kind] || ''}`) }));
    const chips = [['all', 'Vše', items.length], ...Object.keys(MAT_KINDS).filter((k) => items.some((m) => m.kind === k)).map((k) => [k, MAT_KINDS[k], items.filter((m) => m.kind === k).length])];
    const tools = items.length ? `
      <div class="mat-tools">
        <input type="search" id="mat-q" value="${esc(this.mat.q)}" placeholder="Hledat materiál…" aria-label="Hledat materiál" autocomplete="off">
        <div class="seg" role="group" aria-label="Typ materiálu">
          ${chips.map(([v, t, n]) => `<button type="button" data-mkind="${v}" aria-pressed="${this.mat.kind === v}">${t} <span class="cnt">${n}</span></button>`).join('')}
        </div>
        ${subjects.length > 1 ? `<label>Předmět<select id="mat-subject"><option value="all">Všechny předměty</option>${subjects.map((x) => `<option value="${esc(x)}"${this.mat.subject === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` : ''}
      </div>
      <p class="hint" id="mat-count" aria-live="polite"></p>
      <ul class="mat-list" id="mat-list"></ul>
      <p class="empty" id="mat-empty" hidden>Žádný materiál neodpovídá hledání. <button type="button" class="link-btn" data-mreset>Zrušit filtry</button></p>`
      : '<p class="empty">Zatím nejsou k dispozici žádné materiály.</p>';
    this.body.innerHTML = form + tools;

    this.bind('mat-form', async (f) => {
      await http('/api/materials', { method: 'POST', body: { ...f, group_id: Number(f.group_id) } });
      await this.show_materials();
      this.ok('Materiál byl přidán.');
    });
    this.body.oninput = (e) => { if (e.target.id === 'mat-q') { this.mat.q = e.target.value; this.drawMaterials(); } };
    this.body.onchange = (e) => { if (e.target.id === 'mat-subject') { this.mat.subject = e.target.value; this.drawMaterials(); } };
    this.body.onclick = async (e) => {
      const k = e.target.closest('[data-mkind]');
      if (k) {
        this.mat.kind = k.dataset.mkind;
        this.body.querySelectorAll('[data-mkind]').forEach((x) => x.setAttribute('aria-pressed', String(x === k)));
        return this.drawMaterials();
      }
      if (e.target.closest('[data-mreset]')) { this.mat = { q: '', kind: 'all', subject: 'all' }; return this.show_materials(); }
      const b = e.target.closest('[data-del]');
      if (!b) return;
      const ok = await this.confirmDlg({ title: 'Smazat materiál', text: `Opravdu chcete smazat materiál „${b.dataset.title}“? Tuto akci nelze vrátit.`, yes: 'Ano, smazat' });
      if (!ok) return;
      try { await API.delMaterial(b.dataset.del); await this.show_materials(); this.ok('Materiál byl smazán.'); } catch (er) { this.err(er.message); }
    };
    this.drawMaterials();
  }

  /* Okamžité filtrování nad načtenými daty (hledání bez diakritiky přes norm()) */
  drawMaterials() {
    const host = $('mat-list');
    if (!host) return;
    const role = this.user.role, { q, kind, subject } = this.mat, nq = norm(q);
    const list = this.matItems.filter(({ m, search }) =>
      (kind === 'all' || m.kind === kind) && (subject === 'all' || m.subject === subject) && (!nq || search.includes(nq)));
    host.innerHTML = list.map(({ m }) => `<li>${icon(MAT_ICONS[m.kind] || 'file')}
      <a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${esc(m.title)}</a>
      <span class="tag-opt muted">${esc(MAT_KINDS[m.kind] || m.kind)}</span>
      <small>${esc(m.subject)}${m.group_title ? ' · ' + esc(m.group_title) : ''}${role === 'admin' ? ' · ' + esc(m.uploader) : ''}</small>
      ${this.matManage ? `<button type="button" class="btn-sm ghost" data-del="${m.id}" data-title="${esc(m.title)}" aria-label="Smazat ${esc(m.title)}">Smazat</button>` : ''}</li>`).join('');
    $('mat-count').textContent = `Zobrazeno ${list.length} z ${this.matItems.length} materiálů`;
    $('mat-empty').hidden = list.length > 0;
  }

  async show_chat() {
    const { role } = this.user;
    const list = await API.conversations();
    // „Napsat učiteli“ z karty kurzu otevře rovnou konverzaci daného kurzu
    const target = this.chatTarget; this.chatTarget = null;
    const idx = Math.max(0, target ? list.findIndex((c) => (c.group_ids || [c.group_id]).includes(target.g) && c.student_id === target.s) : 0);
    let bcast = '';
    if (role === 'teacher') {
      this.groups = await API.teacherGroups();
      if (this.groups.length) bcast = `<form class="panel" id="bcast-form"><h2>Zpráva celé skupině</h2><div class="form-row">
        <label>Skupina<select name="group_id">${options(this.groups, 'id', 'title')}</select></label>
        <label style="flex:1 1 260px">Zpráva<input name="body" required maxlength="2000" autocomplete="off"></label>
        <button class="btn fill" type="submit">Odeslat všem</button></div></form>`;
    }
    this.body.innerHTML = bcast + (list.length ? `<div class="chat">
      <div class="chat-list">
        ${role !== 'student' ? '<input type="search" class="chat-find" placeholder="Hledat žáka nebo skupinu…" aria-label="Hledat konverzaci">' : ''}
        ${list.map((c, i) => `<button type="button" data-g="${c.group_id}" data-s="${c.student_id}" aria-current="${i === idx}"><span class="chat-lbl">${esc(c.label)}</span>${c.unread && i !== idx ? `<span class="msg-badge" title="Nové zprávy">${icon('chat')}${c.unread}</span>` : ''}</button>`).join('')}</div>
      <div class="chat-pane"><div class="chat-head" id="chat-head">${esc(list[idx].label)}</div><div class="chat-log" id="chat-log"></div>
        <form class="chat-form" id="chat-form"><input name="body" placeholder="Napište zprávu…" autocomplete="off" maxlength="2000" required><button class="btn-sm" type="submit">Odeslat</button></form></div></div>`
      : `<p class="empty">${role === 'student' ? 'Zatím nemáte žádného lektora. Napsat můžete lektorům kurzů, které studujete nebo jste již dokončili.' : 'Zatím nemáte žádné konverzace.'}</p>`);
    this.bind('bcast-form', async (f, form) => {
      const r = await API.broadcast({ group_id: Number(f.group_id), body: f.body });
      form.body.value = '';
      this.ok(`Zpráva odeslána (${r.sent} žákům).`);
    });
    if (!list.length) return;

    let active = { g: list[idx].group_id, s: list[idx].student_id };
    const load = async () => {
      const log = $('chat-log');
      if (!log) return clearInterval(this.pollTimer);
      const msgs = await API.messages(active.g, active.s);
      log.innerHTML = msgs.length
        ? msgs.map((m) => {
          const staff = m.sender_role !== 'student';
          const who = staff ? `${esc(m.full_name)} — [${esc(m.group_title)}]` : esc(m.full_name);   // učitel: „Jméno — [Název kurzu]“
          return `<div class="msg${m.sender_id === this.user.id ? ' me' : ''}${staff ? ' staff' : ''}">${esc(m.body)}<small>${who} · ${fmtDate(m.created_at)}</small></div>`;
        }).join('')
        : '<p class="chat-empty">Zatím žádné zprávy.</p>';
      log.scrollTop = log.scrollHeight;
      this.refreshChatBadges(active).catch(() => {});
    };
    const pane = this.body.querySelector('.chat-list');
    pane.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-g]');
      if (!b) return;
      pane.querySelectorAll('button[data-g]').forEach((x) => x.setAttribute('aria-current', String(x === b)));
      active = { g: b.dataset.g, s: b.dataset.s };
      b.querySelector('.msg-badge')?.remove();
      $('chat-head').textContent = b.querySelector('.chat-lbl')?.textContent || b.textContent;
      load();
    });
    pane.querySelector('.chat-find')?.addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      pane.querySelectorAll('button[data-g]').forEach((b) => { b.hidden = !b.textContent.toLowerCase().includes(q); });
    });
    $('chat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = e.target.body;
      try { await API.send({ group_id: active.g, student_id: active.s, body: input.value }); input.value = ''; load(); } catch (er) { this.err(er.message); }
    });
    await load();
    this.pollTimer = setInterval(() => load().catch(() => {}), 5000);
  }

  /* Odznaky nových zpráv u konverzací (aktivní konverzace se čtením vynuluje) */
  async refreshChatBadges(active) {
    const list = await API.conversations();
    this.body?.querySelectorAll('.chat-list button[data-g]').forEach((b) => {
      const c = list.find((x) => String(x.group_id) === b.dataset.g && String(x.student_id) === b.dataset.s);
      const isActive = b.dataset.g === String(active.g) && b.dataset.s === String(active.s);
      b.querySelector('.msg-badge')?.remove();
      if (c && c.unread > 0 && !isActive) b.insertAdjacentHTML('beforeend', `<span class="msg-badge" title="Nové zprávy">${icon('chat')}${c.unread}</span>`);
    });
    this.notifier?.refresh();
  }

  /* ---------- Moje kurzy: podzáložky (probíhající / dokončené / katalog všech kurzů) ---------- */
  /* Načte „Moje kurzy“ ze serveru (jen při vstupu do sekce a po změně: přihlášení / odhlášení z kurzu).
     Přepínání záložek, hledání, filtr a řazení pak běží nad daty v paměti bez dotazů a bez překreslení celé stránky. */
  async show_courses() {
    if (!this.coursesTab) this.coursesTab = 'current';
    if (!this.cat) this.cat = { q: '', onlyFit: false, sort: 'rel', limit: CAT_PAGE };
    const mine = await API.myCourses();
    this.myGroupIds = new Set(mine.map((c) => c.id));
    this.cc = {
      current: mine.filter((c) => !c.is_completed)
        .sort((a, b) => String(a.nearest_lesson?.starts_at || '~').localeCompare(String(b.nearest_lesson?.starts_at || '~'))),
      done: mine.filter((c) => c.is_completed)
        .sort((a, b) => String(b.last_lesson_at || '').localeCompare(String(a.last_lesson_at || ''))),
      catalog: new Map(), pending: new Map()
    };
    this.bindCourses();
    await this.renderCourses();
    if (this.coursesTab !== 'catalog') this.loadCatalog().catch(() => {});   // katalog se dočte na pozadí, přepnutí je pak okamžité
  }

  /* Katalog všech kurzů: jeden dotaz na město, výsledek (vč. předpočítaného hledaného textu) zůstává v paměti */
  loadCatalog() {
    const cc = this.cc, city = this.cityId(), key = String(city || 0);
    if (cc.catalog.has(key)) return Promise.resolve(cc.catalog.get(key));
    if (!cc.pending.has(key)) {
      cc.pending.set(key, API.groups('every', city).then((rows) => {
        const items = rows.map((g) => ({ g, search: norm(`${g.title} ${g.subject}`), html: null }));
        cc.catalog.set(key, items);
        cc.pending.delete(key);
        return items;
      }, (er) => { cc.pending.delete(key); throw er; }));
    }
    return cc.pending.get(key);
  }

  async renderCourses() {
    const cc = this.cc;
    if (!cc || this.tab !== 'courses') return;
    const tab = this.coursesTab;
    const tok = this.cTok = (this.cTok || 0) + 1;
    const SUBTABS = [['current', 'Moje probíhající', cc.current.length], ['done', 'Dokončené kurzy', cc.done.length], ['catalog', 'Katalog všech kurzů', null]];
    const bar = `
      <div class="catalog-bar">
        <div class="seg" role="group" aria-label="Moje kurzy">
          ${SUBTABS.map(([v, t, n]) => `<button type="button" data-ctab="${v}" aria-pressed="${tab === v}">${t}${n === null ? '' : ` <span class="cnt">${n}</span>`}</button>`).join('')}
        </div>
      </div>`;
    let content;
    if (tab === 'done') content = this.coursesDoneHtml(cc.done);
    else if (tab === 'current') content = this.coursesCurrentHtml(cc.current);
    else {
      if (!cc.catalog.has(String(this.cityId() || 0))) {
        this.body.innerHTML = bar + skeletons(2);
        await this.loadCatalog();
        if (tok !== this.cTok || this.tab !== 'courses' || this.cc !== cc) return;     // mezitím se přepnulo jinam
      }
      content = this.coursesCatalogHtml();
    }
    this.body.innerHTML = bar + content;
    if (tab === 'catalog') this.drawCatalog();
  }

  bindCourses() {
    const fail = (er) => this.err(er.message);
    this.body.onclick = async (e) => {
      const t = e.target.closest('[data-ctab]');
      if (t) { this.coursesTab = t.dataset.ctab; return this.renderCourses().catch(fail); }
      if (e.target.closest('[data-more]')) { this.cat.limit += CAT_PAGE; return this.drawCatalog(); }
      const go = e.target.closest('[data-go]');
      if (go) return this.go(go.dataset.go);
      const write = e.target.closest('[data-write]');
      if (write) { this.chatTarget = { g: Number(write.dataset.write), s: this.user.id }; return this.go('#/ucet/chat'); }
      const leave = e.target.closest('[data-leave]');
      if (leave) {
        const r = await this.dialog({
          title: 'Odhlášení z kurzu', big: true,
          html: `<p class="dlg-sub">${esc(leave.dataset.title)}</p>
            <p class="dlg-warn"><strong>Pozor!</strong> Při odhlášení z kurzu se zaplacená částka nevrací. Opravdu chcete kurz opustit?</p>`,
          actions: [{ id: 'yes', label: 'Ano, odhlásit se z kurzu', cls: 'btn-sm danger' }, { id: 'no', label: 'Zůstat v kurzu', cls: 'btn fill primary' }]
        });
        if (r !== 'yes') return;
        try {
          await API.leave(leave.dataset.leave);
          await this.show_courses();                       // data se změnila: čerstvé načtení
          this.ok(`Byli jste odhlášeni z kurzu „${leave.dataset.title}“.`);
          this.notifier?.refresh();
        } catch (er) { this.err(er.message); }
        return;
      }
      const det = e.target.closest('[data-detail]');
      if (det) return window.site?.openCourse(det.dataset.detail);
      const b = e.target.closest('[data-join]');
      if (!b) {
        // klik kamkoli do karty (mimo odkazy a tlačítka) otevře detail kurzu
        const card = e.target.closest('.course-card[data-slug]');
        if (card && card.dataset.slug && !e.target.closest('a, button, input, select')) window.site?.openCourse(card.dataset.slug);
        return;
      }
      b.disabled = true;
      try {
        await API.join(b.dataset.join);
        await this.show_courses();
        this.ok('Dítě bylo přihlášeno na kurz. Najdete ho v sekci „Moje probíhající“.');
      } catch (er) { b.disabled = false; this.err(er.message); }
    };
    this.body.oninput = (e) => {
      if (e.target.id !== 'course-q') return;
      this.cat.q = e.target.value; this.cat.limit = CAT_PAGE; this.drawCatalog();
    };
    this.body.onchange = (e) => {
      if (e.target.id === 'only-fit') this.cat.onlyFit = e.target.checked;
      else if (e.target.id === 'course-sort') this.cat.sort = e.target.value;
      else return;
      this.cat.limit = CAT_PAGE; this.drawCatalog();
    };
  }

  /* Filtr + řazení v paměti, do DOM jde jen aktuální stránka karet (HTML karty se vytváří líně a pamatuje) */
  drawCatalog() {
    const items = this.cc?.catalog.get(String(this.cityId() || 0));
    const host = $('catalog-list');
    if (!items || !host) return;
    const { q, onlyFit, sort, limit } = this.cat;
    const nq = norm(q);
    const list = items.filter((it) => (!nq || it.search.includes(nq)) && (!onlyFit || it.g.eligible)).sort((CAT_SORTS[sort] || CAT_SORTS.rel)[1]);
    const shown = list.slice(0, limit);
    host.innerHTML = shown.map((it) => it.html || (it.html = this.catalogCardHtml(it.g))).join('');
    $('course-count').textContent = `Zobrazeno ${shown.length} z ${list.length} kurzů${list.length !== items.length ? ` (celkem ${items.length})` : ''}`;
    $('course-empty').hidden = list.length > 0;
    const more = $('course-more');
    if (more) { more.hidden = list.length <= shown.length; more.textContent = `Zobrazit další (${list.length - shown.length})`; }
  }

  courseWhere(c) {
    return c.format === 'online' ? `${icon('globe')}Online – odkudkoli` : `${icon('pin')}${esc(c.city_name || 'Prezenčně')}`;
  }

  lessonProgress(c) {
    if (!c.lessons_total) return '<p class="course-note">Rozvrh se připravuje.</p>';
    const done = c.lessons_total - c.lessons_left, pct = Math.round((done / c.lessons_total) * 100);
    return `<div class="lesson-prog"><div class="att-top"><span>Pokrok kurzu</span><strong>${done} / ${c.lessons_total} lekcí</strong></div>
      <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${c.lessons_total}" aria-valuenow="${done}" aria-label="Odučeno ${done} z ${c.lessons_total} lekcí"><i style="width:${pct}%"></i></div></div>`;
  }

  coursesCurrentHtml(list) {
    if (!list.length) {
      return `<p class="empty">Zatím nemáte žádné probíhající kurzy. <button type="button" class="link-btn" data-ctab="catalog">Vybrat kurz v katalogu</button></p>`;
    }
    return `<div class="grid lessons courses-list">${list.map((c) => {
      const n = c.nearest_lesson;
      let action;
      if (!n) action = '<p class="course-note">Termíny lekcí budou upřesněny.</p>';
      else if (n.online_url && isHttpUrl(n.online_url)) {
        action = `<a class="btn fill join-btn" href="${esc(n.online_url)}" target="_blank" rel="noopener">Připojit se k výuce</a>`;
      } else if (n.room) action = `<span class="room-pill">${icon('pin')}Učebna ${esc(n.room)}</span>`;
      else action = `<p class="course-note">${c.format === 'online' ? 'Odkaz na lekci bude doplněn.' : 'Učebna bude upřesněna.'}</p>`;
      const teacher = c.teacher_name ? `${esc(c.teacher_name)}${c.teacher_exp != null ? ` · praxe ${yearsText(c.teacher_exp)}` : ''}` : 'bude upřesněn';
      return `
      <article class="card course-card" data-slug="${esc(c.subject_slug || '')}">
        <div class="card-head"><span class="tag-opt${c.kind === 'solo' ? ' muted' : ''}">${c.kind === 'solo' ? 'Individuální 1-na-1' : 'Skupina'}</span><span class="badge free">Probíhá</span></div>
        <h3>${esc(c.title)}</h3>
        <p class="where-line">${this.courseWhere(c)}</p>
        ${this.lessonProgress(c)}
        <div class="next-lesson">
          <small>Nejbližší lekce</small>
          <strong>${n ? esc(fmtLessonSlot(n.starts_at, n.ends_at)) : 'Zatím nenaplánována'}</strong>
        </div>
        <div class="course-action">${action}</div>
        <dl class="course-dl">
          <dt>Předmět</dt><dd>${esc(c.subject)}</dd>
          <dt>Lektor</dt><dd>${teacher}</dd>
          <dt>Věk</dt><dd>${c.age_min}–${c.age_max} let</dd>
          <dt>Lekce</dt><dd>${c.lessons_total ? `zbývá ${c.lessons_left} z ${c.lessons_total}` : 'rozvrh se připravuje'}</dd>
          <dt>Cena</dt><dd>${czk.format(c.price)} Kč / měsíc</dd>
          <dt>Přihlášen od</dt><dd>${esc(fmtDay(sqlDate(c.joined_at)))}</dd>
        </dl>
        <div class="course-btns">
          <button type="button" class="btn-sm" data-detail="${esc(c.subject_slug || '')}">Detail kurzu</button>
          <button type="button" class="btn-sm ghost" data-write="${c.id}" ${c.teacher_name ? '' : 'disabled title="Lektor zatím nebyl přiřazen"'}>Napsat učiteli</button>
          <button type="button" class="btn-sm ghost danger" data-leave="${c.id}" data-title="${esc(c.title)}">Odhlásit se z kurzu</button>
        </div>
      </article>`;
    }).join('')}</div>`;
  }

  coursesDoneHtml(list) {
    if (!list.length) {
      return '<p class="empty">Zatím nemáte žádné dokončené kurzy. Kurz se zde objeví po skončení všech lekcí v rozvrhu.</p>';
    }
    return `<div class="grid lessons courses-list">${list.map((c) => {
      const a = c.attendance;
      const att = a.pct === null
        ? '<p class="course-note">Docházka nebyla zaznamenána.</p>'
        : `<div class="att-meter">
            <div class="att-top"><span>Docházka</span><strong>${a.pct} %</strong></div>
            <div class="bar" role="img" aria-label="Docházka ${a.pct} %"><i style="width:${a.pct}%"></i></div>
            <small>Přítomen ${a.present} z ${a.marked} zaznamenaných lekcí${a.excused ? ` · omluven ${a.excused}×` : ''}</small>
          </div>`;
      const mats = c.materials_count
        ? `<button type="button" class="link-btn" data-go="#/ucet/materials">Materiály kurzu (${c.materials_count})</button>`
        : '<span class="muted-s">K tomuto kurzu nejsou materiály.</span>';
      return `
      <article class="card course-card done" data-slug="${esc(c.subject_slug || '')}">
        <div class="card-head"><span class="badge free">Kurz dokončen</span><span class="tag-opt muted">${c.kind === 'solo' ? '1-na-1' : 'Skupina'}</span></div>
        <h3>${esc(c.title)}</h3>
        <p class="where-line">${this.courseWhere(c)}</p>
        <p class="where-line">${icon('user')}Lektor: <strong>${esc(c.teacher_name || '–')}</strong></p>
        <p class="where-line">${icon('calendar')}Dokončeno: ${c.last_lesson_at ? esc(fmtDay(c.last_lesson_at)) : '–'}</p>
        ${att}
        <div class="course-action">${mats}<div style="margin-top:10px"><button type="button" class="btn-sm" data-detail="${esc(c.subject_slug || '')}">Detail kurzu</button></div></div>
      </article>`;
    }).join('')}</div>`;
  }

  catalogCardHtml(g) {
    let action;
    if (g.joined) action = `<span class="joined-plate${g.is_completed ? ' done' : ''}" role="status">Přihlášeno · ${g.is_completed ? 'Dokončeno' : 'Aktivní'}</span>`;
    else if (g.seats <= 0) action = '<button type="button" class="btn-sm" disabled>Obsazeno</button>';
    else if (!g.eligible) action = '<button type="button" class="btn-sm" disabled title="Kurz neodpovídá věku dítěte nebo městu">Nevyhovuje věku či městu</button>';
    else action = `<button type="button" class="btn-sm" data-join="${g.id}">Přihlásit se</button>`;
    return `
      <article class="card course-card" data-slug="${esc(g.subject_slug || '')}">
        <div class="card-head"><span class="tag-opt${g.kind === 'solo' ? ' muted' : ''}">${g.kind === 'solo' ? 'Individuální 1-na-1' : 'Skupina'}</span>${seatsBadge(Number(g.seats))}</div>
        <h3>${esc(g.title)}</h3>
        <p class="where-line">${this.courseWhere(g)}</p>
        <p class="where-line">${icon('user')}Lektor: ${esc(g.teacher_name || 'bude upřesněn')}</p>
        ${g.next_start && !g.is_completed ? `<p class="where-line">${icon('calendar')}Nejbližší lekce: ${esc(fmtLessonSlot(g.next_start))}</p>` : ''}
        <div class="meta"><span class="age">${icon('users')}${g.age_min}–${g.age_max} let</span><span class="price">${czk.format(g.price)} Kč</span></div>
        <div class="course-action">${action}</div>
      </article>`;
  }

  coursesCatalogHtml() {
    const c = this.cat;
    return `
      <div class="course-tools">
        <input type="search" id="course-q" value="${esc(c.q)}" placeholder="Hledat kurz podle názvu…" aria-label="Hledat kurz podle názvu" autocomplete="off">
        <label class="check"><input type="checkbox" id="only-fit"${c.onlyFit ? ' checked' : ''}><span>Jen vhodné pro věk a město</span></label>
        <label>Řazení<select id="course-sort">${Object.entries(CAT_SORTS).map(([k, v]) => `<option value="${k}"${c.sort === k ? ' selected' : ''}>${v[0]}</option>`).join('')}</select></label>
      </div>
      <p class="hint" id="course-count" aria-live="polite"></p>
      <div class="grid lessons" id="catalog-list"></div>
      <p class="empty" id="course-empty" hidden>Žádný kurz neodpovídá hledání. Zkuste jiný název.</p>
      <p><button type="button" class="btn-sm ghost" id="course-more" data-more hidden></button></p>`;
  }

  async show_attendance() {
    const rows = await API.attendance();
    if (!rows.length) { this.body.innerHTML = '<p class="empty">Docházka se zobrazí po první odučené lekci.</p>'; return; }
    if (!this.att) this.att = { subject: 'all', status: 'all' };
    this.attRows = rows;
    const subjects = [...new Set(rows.map((r) => r.subject))].sort((a, b) => COLL.compare(a, b));
    if (this.att.subject !== 'all' && !subjects.includes(this.att.subject)) this.att.subject = 'all';
    this.body.innerHTML = `
      <div class="att-tools">
        <div class="seg" role="group" aria-label="Stav docházky" id="att-status"></div>
        ${subjects.length > 1 ? `<label>Kurz / předmět<select id="att-subject"><option value="all">Všechny kurzy</option>${subjects.map((x) => `<option value="${esc(x)}"${this.att.subject === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` : ''}
      </div>
      <div id="att-out"></div>`;
    this.body.onchange = (e) => { if (e.target.id === 'att-subject') { this.att.subject = e.target.value; this.drawAttendance(); } };
    this.body.onclick = (e) => {
      const b = e.target.closest('[data-astatus]');
      if (!b) return;
      this.att.status = b.dataset.astatus;
      this.drawAttendance();
    };
    this.drawAttendance();
  }

  /* Souhrn (procento + ukazatel) se počítá za vybraný kurz; tabulku navíc zužuje filtr stavu */
  drawAttendance() {
    const { subject, status } = this.att;
    const base = this.attRows.filter((r) => subject === 'all' || r.subject === subject);
    const n = (st) => base.filter((r) => r.status === st).length;
    const pct = base.length ? Math.round((n('present') / base.length) * 100) : 0;
    const list = base.filter((r) => status === 'all' || r.status === status);
    const chips = [['all', 'Vše', base.length], ['present', 'Přítomen', n('present')], ['excused', 'Omluven', n('excused')], ['absent', 'Nepřítomen', n('absent')]];
    $('att-status').innerHTML = chips.map(([v, t, c]) => `<button type="button" data-astatus="${v}" aria-pressed="${status === v}">${t} <span class="cnt">${c}</span></button>`).join('');
    $('att-out').innerHTML = `
      <div class="att-summary">
        <div class="att-meter">
          <div class="att-top"><span>Docházka${subject === 'all' ? ' celkem' : ` – ${esc(subject)}`}</span><strong>${pct} %</strong></div>
          <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Docházka ${pct} %"><i style="width:${pct}%"></i></div>
          <small>Přítomen ${n('present')} z ${base.length} lekcí · omluveno ${n('excused')}× · neomluveno ${n('absent')}×</small>
        </div>
      </div>
      ${list.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Datum</th><th>Předmět / skupina</th><th>Stav</th></tr></thead><tbody>
      ${list.map((r) => { const [c, t] = ATT_LABELS[r.status] || ['few', r.status];
        return `<tr><td>${fmtDate(r.starts_at)}</td><td>${esc(r.subject)} — ${esc(r.group_title)}</td><td><span class="badge ${c}">${t}</span></td></tr>`; }).join('')}
      </tbody></table></div>` : '<p class="empty">Pro tento filtr nejsou žádné záznamy.</p>'}`;
  }

  /* ---------- Anketa (první přihlášení) a nastavení profilu: jeden formulář ---------- */
  async show_onboarding() { return this.profileForm(true); }
  async show_settings() { return this.profileForm(false); }

  async profileForm(first) {
    const u = this.user;
    if (!this.cities.length) this.cities = await API.cities();
    const cityVal = u.city_id || this.cityId() || '';
    const lock = (label, value, note) => `<label>${label}
        <span class="locked-field"><input value="${esc(value)}" disabled>${icon('lock')}</span><small class="field-hint">${note}</small></label>`;
    const avatar = u.avatar_url ? `<img class="onb-avatar" src="${esc(u.avatar_url)}" alt="" referrerpolicy="no-referrer">` : '';

    this.body.innerHTML = `<form class="panel onb" id="profile-form" novalidate>
      <h2>${first ? 'Vítejte! Dokončete registraci' : 'Nastavení profilu'}</h2>
      ${first ? '<p class="hint">Než zobrazíme kurzy a rozvrh, vyplňte prosím několik údajů o vás a dítěti. Potrvá to chvilku.</p>' : ''}
      <div class="onb-grid">
        ${avatar ? `<div class="onb-ava-row">${avatar}<span class="hint">Foto z účtu Google</span></div>` : ''}
        ${u.email ? lock('E-mail', u.email, u.via_google ? 'Převzato z účtu Google' : 'Ověřeno při registraci, nelze změnit') : ''}
        ${u.phone ? lock('Telefon', u.phone, 'Ověřeno při registraci, nelze změnit') : ''}
        <label>Jméno (rodič / žák)<input name="first_name" required maxlength="60" autocomplete="given-name" value="${esc(u.first_name || '')}"></label>
        <label>Příjmení<input name="last_name" required maxlength="60" autocomplete="family-name" value="${esc(u.last_name || '')}"></label>
        <label>Jméno dítěte <small class="field-hint">nepovinné</small><input name="child_name" maxlength="60" value="${esc(u.child_name || '')}"></label>
        <label>Datum narození dítěte
          <input name="date_of_birth" type="text" inputmode="numeric" autocomplete="bday" required maxlength="10" placeholder="DD.MM.RRRR" pattern="\\d{2}\\.\\d{2}\\.\\d{4}" value="${esc(fmtDob(u.date_of_birth))}">
          <small class="field-hint" id="age-hint">${u.age != null ? `Věk: ${u.age} let` : 'Kurzy jsou pro děti ve věku 4–17 let'}</small></label>
        <label>Město<select name="city_id" required>
          <option value="" ${cityVal ? '' : 'selected'} disabled>Vyberte město…</option>${options(this.cities, 'id', 'name', Number(cityVal))}</select></label>
        <label>Formát výuky<select name="format" required>
          <option value="onsite"${u.format === 'online' ? '' : ' selected'}>Prezenčně</option>
          <option value="online"${u.format === 'online' ? ' selected' : ''}>Online</option></select></label>
      </div>
      <div class="onb-actions"><button class="btn fill" type="submit">${first ? 'Uložit anketu' : 'Uložit'}</button></div>
    </form>`;

    const dob = this.body.querySelector('[name=date_of_birth]');
    dob.addEventListener('input', (ev) => {
      if (!String(ev.inputType || '').startsWith('delete')) maskDob(dob);
      const a = ageOf(parseDob(dob.value));
      $('age-hint').textContent = a == null ? '' : a < 4 || a > 17 ? `Věk: ${a} – kurzy jsou pro děti ve věku 4–17 let` : `Věk: ${a} let`;
    });
    this.bind('profile-form', async (f) => {
      const iso = parseDob(f.date_of_birth);
      if (!iso) throw new Error('Zadejte datum narození ve formátu DD.MM.RRRR (např. 15.04.2014).');
      await API.saveProfile({ first_name: f.first_name, last_name: f.last_name, child_name: f.child_name,
        date_of_birth: iso, city_id: Number(f.city_id), format: f.format });
      this.setUser(await API.me());
      lsSet('ss_city', String(this.user.city_id)); this.fillCitySelect();
      this.scope = null;                                // výchozí pohled katalogu dle formátu
      if (first) return this.go('#/ucet');                  // po anketě rovnou na hlavní stránku
      this.ok('Profil byl uložen.');
    });
  }

  async show_groups() {
    const groups = this.groups = await API.teacherGroups();
    if (!groups.length) { this.body.innerHTML = '<p class="empty">Zatím vám nebyla přiřazena žádná skupina. Kontaktujte administrátora.</p>'; return; }
    this.body.innerHTML = groups.map((g) => `
      <article class="panel grp" data-g="${g.id}">
        <div class="grp-head"><div><h2>${esc(g.title)}</h2>
          <p class="hint">${esc(g.subject)} · ${g.kind === 'solo' ? '1-na-1' : 'Skupina'} · ${g.format === 'online' ? 'Online' : 'Prezenčně' + (g.city_name ? ' · ' + esc(g.city_name) : '')} · ${g.students.length}/${g.capacity} žáků</p></div>
          <button type="button" class="btn-sm" data-att="${g.id}">Docházka</button></div>
        ${g.students.length ? `<ul class="stud-list">${g.students.map((s) => `<li>
          <span class="cab-avatar sm" aria-hidden="true">${esc((s.child_name || s.full_name).charAt(0).toUpperCase())}</span>
          <span><strong>${esc(s.child_name || s.full_name)}</strong><small>${s.age ? s.age + ' let · ' : ''}${esc(s.full_name)}</small></span></li>`).join('')}</ul>`
          : '<p class="hint">Do skupiny zatím nikdo nenastoupil.</p>'}
        <div class="att" data-box hidden></div>
      </article>`).join('');
    this.body.onclick = async (e) => {
      const a = e.target.closest('[data-att]');
      const s = e.target.closest('[data-save]');
      try {
        if (a) await this.openAtt(a.dataset.att);
        if (s) await this.saveAtt(s);
      } catch (er) { this.err(er.message); }
    };
    this.body.onchange = (e) => {
      const sel = e.target.closest('[data-lesson]');
      if (sel) this.loadMarks(sel.closest('[data-box]'), sel.closest('[data-g]').dataset.g).catch((er) => this.err(er.message));
    };
  }

  async openAtt(gid) {
    const box = this.body.querySelector(`[data-g="${gid}"] [data-box]`);
    if (!box.hidden) { box.hidden = true; return; }
    const lessons = await API.groupLessons(gid);
    box.hidden = false;
    if (!lessons.length) { box.innerHTML = '<p class="hint">Skupina nemá v rozvrhu žádné lekce.</p>'; return; }
    box.innerHTML = `<label>Lekce<select data-lesson>${lessons.map((l) => `<option value="${l.id}">${fmtDate(l.starts_at)}${l.is_extra ? ' (mimořádná)' : ''}</option>`).join('')}</select></label><div data-marks></div>`;
    await this.loadMarks(box, gid);
  }

  async loadMarks(box, gid) {
    const sid = box.querySelector('[data-lesson]').value;
    const g = this.groups.find((x) => x.id === Number(gid));
    const saved = Object.fromEntries((await API.lessonMarks(sid)).map((m) => [m.user_id, m.status]));
    const ATT = { present: 'Přítomen', excused: 'Omluven', absent: 'Nepřítomen' };
    box.querySelector('[data-marks]').innerHTML = g.students.length
      ? `<p class="hint">Neoznačení žáci jsou předvyplněni jako přítomní. Po uložení se záznam zapíše do databáze.</p><div class="table-wrap"><table class="tbl"><tbody>
        ${g.students.map((s) => `<tr data-u="${s.id}"><td>${esc(s.child_name || s.full_name)}</td><td><select aria-label="Stav">
          ${Object.entries(ATT).map(([k, t]) => `<option value="${k}"${(saved[s.id] || 'present') === k ? ' selected' : ''}>${t}</option>`).join('')}</select></td>
          <td><small class="muted-s">${saved[s.id] ? 'uloženo' : 'zatím neuloženo'}</small></td></tr>`).join('')}
        </tbody></table></div>
        <button type="button" class="btn-sm" data-save="${sid}" style="margin-top:12px">Uložit docházku</button>
        <p class="form-msg" data-att-msg role="status"></p>`
      : '<p class="hint">Ve skupině nejsou žádní žáci.</p>';
  }

  async saveAtt(btn) {
    const box = btn.closest('[data-box]');
    const gid = btn.closest('[data-g]').dataset.g;
    const marks = [...box.querySelectorAll('tr[data-u]')]
      .map((tr) => ({ user_id: Number(tr.dataset.u), status: tr.querySelector('select').value }));
    btn.disabled = true;
    try {
      const r = await API.saveMarks(btn.dataset.save, marks);
      await this.loadMarks(box, gid);                       // znovu načteno z DB = důkaz uložení
      const m = box.querySelector('[data-att-msg]');
      if (m) { m.className = 'form-msg ok'; m.textContent = `Docházka uložena (${r.saved} žáků).`; }
    } catch (er) {
      btn.disabled = false;
      const m = box.querySelector('[data-att-msg]');
      if (m) { m.className = 'form-msg'; m.textContent = er.message; } else this.err(er.message);
    }
  }

  async show_users() {
    this.usersData = await API.users();
    if (!this.usersTab) this.usersTab = 'teacher';
    if (this.usersQ == null) this.usersQ = '';
    const TABS = [['teacher', 'Učitelé'], ['student', 'Studenti'], ['admin', 'Administrátoři']];
    const count = (r) => this.usersData.filter((u) => u.role === r).length;
    this.body.innerHTML = `
      <div class="catalog-bar"><div class="seg" role="group" aria-label="Typ uživatele">
        ${TABS.map(([v, t]) => `<button type="button" data-utab="${v}" aria-pressed="${this.usersTab === v}">${t} <span class="cnt">${count(v)}</span></button>`).join('')}
      </div></div>
      <div class="course-tools">
        <input type="search" id="user-q" value="${esc(this.usersQ)}" autocomplete="off"
               placeholder="Hledat podle příjmení, čísla skupiny (např. 12) nebo názvu kurzu…" aria-label="Hledat uživatele">
      </div>
      <p class="hint" id="user-count" aria-live="polite"></p>
      <div id="users-list"></div>`;
    this.drawUsers();
    this.body.oninput = (e) => { if (e.target.id === 'user-q') { this.usersQ = e.target.value; this.drawUsers(); } };
    this.body.onclick = (e) => {
      const del = e.target.closest('[data-del-user]');
      if (del) return this.deleteUser(Number(del.dataset.delUser));
      const t = e.target.closest('[data-utab]');
      if (!t) return;
      this.usersTab = t.dataset.utab;
      this.body.querySelectorAll('[data-utab]').forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
      this.drawUsers();
    };
    this.body.onchange = async (e) => {
      const s = e.target.closest('[data-role]');
      if (!s) return;
      try { await API.setRole(s.dataset.role, s.value); await this.show_users(); this.ok('Role byla změněna.'); }
      catch (er) { this.err(er.message); }
    };
  }

  async deleteUser(id) {
    const u = this.usersData.find((x) => x.id === id);
    if (!u) return;
    const teacher = u.role === 'teacher';
    const r = await this.dialog({
      title: 'Smazat uživatele', big: true,
      html: `<p class="dlg-sub">${esc(u.full_name || u.email || u.phone || '')} <span class="muted-s">(${esc(ROLE_NAMES[u.role] || u.role)})</span></p>
        <p class="dlg-warn"><strong>Opravdu chcete smazat tohoto uživatele?</strong> Účet bude nenávratně odstraněn. ${teacher
          ? `Jeho skupiny${u.groups.length ? ` (${u.groups.length})` : ''} zůstanou bez lektora a budete jim muset přiřadit nového.`
          : 'Žák bude odepsán ze všech kurzů a smažou se jeho zprávy, docházka a platby.'}</p>`,
      actions: [{ id: 'yes', label: 'Ano, smazat', cls: 'btn-sm danger' }, { id: 'no', label: 'Zrušit', cls: 'btn fill primary' }]
    });
    if (r !== 'yes') return;
    try {
      await API.delUser(id);
      await this.show_users();                       // seznam se okamžitě obnoví
      this.ok('Uživatel byl smazán.');
    } catch (er) { this.err(er.message); }
  }

  /* Skupiny seskupené podle oboru a typu: „Kytara (1-na-1): Brno, Ostrava, Plzeň“ */
  groupsList(groups) {
    const map = new Map();
    for (const g of groups) {
      const key = `${g.subject}|${g.kind}`;
      if (!map.has(key)) map.set(key, { subject: g.subject, kind: g.kind, places: new Set(), ids: [] });
      const e = map.get(key);
      e.places.add(g.format === 'online' ? 'Online' : (g.city || 'Prezenčně'));
      e.ids.push(g.id);
    }
    const lines = [...map.values()].sort((a, b) => COLL.compare(a.subject, b.subject) || a.kind.localeCompare(b.kind));
    return `<ul style="margin:0;padding:0;list-style:none;display:grid;gap:4px;font-size:.88rem">${lines.map((e) =>
      `<li title="Skupiny: ${e.ids.map((i) => '#' + i).join(', ')}"><strong>${esc(e.subject)}</strong> <span class="muted-s">(${e.kind === 'solo' ? '1-na-1' : 'skupina'})</span>: ${[...e.places].sort((a, b) => COLL.compare(a, b)).map(esc).join(', ')}</li>`).join('')}</ul>`;
  }

  groupsSummary(groups, open) {
    if (!groups.length) return '<span class="muted-s">—</span>';
    const lines = new Set(groups.map((g) => `${g.subject}|${g.kind}`)).size;
    if (lines <= 3) return this.groupsList(groups);
    return `<details${open ? ' open' : ''}><summary class="link-btn" style="cursor:pointer">Zobrazit všechny skupiny (${groups.length}) ▾</summary><div style="margin-top:8px">${this.groupsList(groups)}</div></details>`;
  }

  /* Učitel: „4 skupiny · 34 žáků“ (rozbalí seznam); od 8 skupin měkké upozornění na vytížení */
  teacherLoad(u, open) {
    const n = u.groups.length;
    if (!n) return '<span class="muted-s">Bez skupin</span>';
    const kids = u.groups.reduce((sum, g) => sum + (g.taken || 0), 0);
    const sk = n === 1 ? 'skupina' : n <= 4 ? 'skupiny' : 'skupin';
    const zk = kids === 1 ? 'žák' : kids >= 2 && kids <= 4 ? 'žáci' : 'žáků';
    return `<details${open ? ' open' : ''}><summary class="link-btn" style="cursor:pointer">${n} ${sk} · ${kids} ${zk} ▾</summary>
      <div style="margin-top:8px">${this.groupsList(u.groups)}</div></details>
      ${n >= 8 ? '<div style="margin-top:6px"><span class="badge few">Vysoké vytížení lektora</span></div>' : ''}`;
  }

  drawUsers() {
    const host = $('users-list');
    if (!host) return;
    const surname = (u) => u.last_name || String(u.full_name || '').trim().split(/\s+/).slice(-1)[0] || '';
    const q = norm(this.usersQ);
    const byNumber = /^#?\d+$/.test(q) ? q.replace('#', '') : null;       // číslo skupiny = přesná shoda s ID
    const match = (u) => {
      if (!q) return true;
      if (byNumber) return u.groups.some((g) => String(g.id) === byNumber);
      return norm([u.full_name, u.email, u.phone, ...u.groups.flatMap((g) => [g.title, g.subject])].join(' ')).includes(q);
    };
    const inTab = this.usersData.filter((u) => u.role === this.usersTab);
    const list = inTab.filter(match).sort((a, b) => COLL.compare(surname(a), surname(b)));
    $('user-count').textContent = `Zobrazeno ${list.length} z ${inTab.length}`;
    host.innerHTML = list.length ? `<div class="table-wrap"><table class="tbl"><thead><tr>
        <th>Jméno</th><th>Kontakt</th><th>${this.usersTab === 'teacher' ? 'Vedené skupiny' : 'Skupiny a kurzy'}</th><th>Role</th><th></th></tr></thead><tbody>
      ${list.map((u) => `<tr><td><strong>${esc(u.full_name || '—')}</strong>${u.role === 'teacher' && u.experience_years != null ? `<br><small class="muted-s">Praxe ${yearsText(u.experience_years)}</small>` : ''}</td>
        <td>${esc(u.email || u.phone || '')}</td>
        <td>${this.usersTab === 'teacher' ? this.teacherLoad(u, !!q) : this.groupsSummary(u.groups, !!q)}</td>
        <td><select data-role="${u.id}" aria-label="Role" ${u.id === this.user.id ? 'disabled title="Vlastní roli změnit nelze"' : ''}>
          ${Object.entries(ROLE_NAMES).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
        <td>${u.role !== 'admin' && u.id !== this.user.id ? `<button type="button" class="icon-btn" data-del-user="${u.id}" style="color:var(--bad)" aria-label="Smazat uživatele ${esc(u.full_name || '')}" title="Smazat uživatele">${icon('trash')}</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">Nikdo neodpovídá hledání.</p>';
  }

  async show_catalog() {
    if (!this.cities.length) this.cities = await API.cities();
    const [subjects, groups, users] = await Promise.all([API.subjects(), API.adminGroups(), API.users()]);
    const teachers = users.filter((u) => u.role === 'teacher');
    const teacherOpts = (sel) => `<option value="">— bez učitele —</option>${options(teachers, 'id', 'full_name', sel)}`;
    this.body.innerHTML = `
      <div class="panel"><h2>Obory</h2>
        <ul class="chips">${subjects.map((s) => `<li>${esc(s.title)}${s.formats !== 'both' ? ` <small class="muted-s">${s.formats === 'group' ? 'skupina' : '1-na-1'}</small>` : ''}<button type="button" data-del-subject="${s.id}" aria-label="Smazat obor ${esc(s.title)}">×</button></li>`).join('') || '<li class="hint">Zatím žádné obory.</li>'}</ul>
        <form id="subj-form" class="form-row" style="margin-top:14px">
          <label>Název<input name="title" required maxlength="60"></label>
          <label>Kód (slug)<input name="slug" pattern="[a-z0-9\\-]{2,60}" placeholder="vygeneruje se z názvu"></label>
          <label>Kategorie<select name="category">${Object.entries(CATEGORY_TITLES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
          <label>Formáty<select name="formats">${Object.entries(FORMAT_TITLES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
          <button class="btn fill" type="submit">Přidat obor</button></form></div>
      <form class="panel" id="group-form"><h2>Nová skupina</h2><div class="form-row">
        <label>Obor<select name="subject_id" required>${options(subjects, 'id', 'title')}</select></label>
        <label>Učitel<select name="teacher_id">${teacherOpts()}</select></label>
        <label>Název<input name="title" required maxlength="80" placeholder="Fotbal 8–10 let"></label>
        <label>Typ<select name="kind"><option value="group">Skupina</option><option value="solo">Individuální</option></select></label>
        <label>Formát<select name="format"><option value="onsite">Prezenčně</option><option value="online">Online</option></select></label>
        <label>Město<select name="city_id">${options(this.cities, 'id', 'name')}</select><small class="field-hint" id="city-hint"></small></label>
        <label>Věk od<input name="age_min" type="number" min="4" max="17" required style="width:80px"></label>
        <label>Věk do<input name="age_max" type="number" min="4" max="17" required style="width:80px"></label>
        <label>Míst<input name="capacity" type="number" min="1" value="10" required style="width:80px"></label>
        <label>Třída od<input name="grade_min" type="number" min="1" max="13" placeholder="1" style="width:80px" title="Jen školní předměty (1–13)"></label>
        <label>Třída do<input name="grade_max" type="number" min="1" max="13" placeholder="13" style="width:80px" title="Jen školní předměty (1–13)"></label>
        <label>Cena (Kč)<input name="price" type="number" min="0" required style="width:110px"></label>
        <button class="btn fill" type="submit">Vytvořit</button></div></form>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>#</th><th>Skupina</th><th>Obor</th><th>Město</th><th>Učitel</th><th>Cena</th><th>Míst</th><th>Obsazeno</th><th></th></tr></thead><tbody>
      ${groups.map((g) => `<tr data-gid="${g.id}"><td>#${g.id}</td><td>${esc(g.title)}</td><td>${esc(g.subject)}</td><td>${g.format === 'online' ? 'Online' : esc(g.city_name || '–')}</td>
        <td><select name="teacher" aria-label="Učitel">${teacherOpts(g.teacher_id)}</select></td>
        <td><input name="price" type="number" min="0" value="${g.price}" style="width:90px" aria-label="Cena"></td>
        <td><input name="capacity" type="number" min="${Math.max(1, g.taken)}" value="${g.capacity}" style="width:70px" aria-label="Míst"></td>
        <td>${g.taken}</td><td><button type="button" class="btn-sm" data-save-group>Uložit</button></td></tr>`).join('')}
      </tbody></table></div>`;

    const reload = async (t) => { await this.show_catalog(); this.ok(t); };
    const refreshSite = async () => {                     // veřejný web hned uvidí nový obor/skupinu
      if (window.site) { await window.site.model.load(); window.site.renderHome(); window.site.render(); }
    };
    const slugify = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

    this.bind('subj-form', async (f) => {
      const title = f.title.trim();
      const slug = f.slug.trim() || slugify(title);
      if (!title) throw new Error('Zadejte název oboru.');
      if (!/^[a-z0-9-]{2,60}$/.test(slug)) throw new Error('Kód oboru smí obsahovat jen a–z, 0–9 a pomlčku (2–60 znaků).');
      await API.addSubject({ ...f, title, slug });
      await reload(`Obor „${title}“ byl přidán.`);
      refreshSite();
    });

    const gf = $('group-form');
    const subjById = (id) => subjects.find((x) => String(x.id) === String(id));
    // prezenční skupiny lektora jsou jen ve městě (městech), kde už prezenčně učí
    const teacherCities = (tid) => {
      const mp = new Map();
      groups.filter((x) => String(x.teacher_id) === String(tid) && x.format === 'onsite' && x.city_id).forEach((x) => mp.set(x.city_id, x.city_name));
      return mp;
    };
    const syncCity = () => {
      const online = gf.format.value === 'online';
      const cs = !online && gf.teacher_id.value ? teacherCities(gf.teacher_id.value) : new Map();
      gf.city_id.disabled = online;
      [...gf.city_id.options].forEach((o) => { o.disabled = cs.size > 0 && !cs.has(Number(o.value)); });
      if (cs.size && !cs.has(Number(gf.city_id.value))) gf.city_id.value = String([...cs.keys()][0]);
      const names = [...cs.values()];
      $('city-hint').textContent = cs.size ? (names.length === 1 ? `Lektor již vyučuje prezenčně v městě ${names[0]}` : `Lektor již vyučuje prezenčně v městech: ${names.join(', ')}`) : '';
    };
    const syncSubject = () => {
      const sub = subjById(gf.subject_id.value);
      const sport = sub?.category === 'sport';
      gf.format.querySelector('option[value="online"]').disabled = sport;          // sport jen prezenčně
      if (sport && gf.format.value === 'online') gf.format.value = 'onsite';
      [...gf.kind.options].forEach((o) => { o.disabled = !!sub && sub.formats !== 'both' && sub.formats !== o.value; });
      if (gf.kind.selectedOptions[0]?.disabled) gf.kind.value = sub.formats;        // obor jen 1-na-1 / jen skupina
      syncCity();
    };
    gf.format.addEventListener('change', syncCity);
    gf.teacher_id.addEventListener('change', syncCity);
    gf.subject_id.addEventListener('change', syncSubject);
    syncSubject();

    this.bind('group-form', async (f) => {
      if (!f.title.trim()) throw new Error('Zadejte název skupiny.');
      if (Number(f.age_min) > Number(f.age_max)) throw new Error('Věk „od“ nesmí být větší než věk „do“.');
      const school = subjById(f.subject_id)?.category === 'subjects';
      const gmin = school && f.grade_min ? Number(f.grade_min) : null, gmax = school && f.grade_max ? Number(f.grade_max) : null;
      if ((gmin == null) !== (gmax == null) || (gmin != null && gmin > gmax)) throw new Error('Vyplňte obě hodnoty ročníku (od ≤ do) nebo žádnou.');
      await API.addGroup({ ...f, title: f.title.trim(), grade_min: gmin, grade_max: gmax,
        city_id: f.format === 'online' ? null : Number(f.city_id), subject_id: Number(f.subject_id),
        teacher_id: f.teacher_id ? Number(f.teacher_id) : null,
        age_min: Number(f.age_min), age_max: Number(f.age_max), capacity: Number(f.capacity), price: Number(f.price) });
      await reload(`Skupina „${f.title.trim()}“ byla vytvořena.`);
      refreshSite();
    });

    this.body.onclick = async (e) => {
      const d = e.target.closest('[data-del-subject]');
      const sv = e.target.closest('[data-save-group]');
      try {
        if (d && await this.confirmDlg({ title: 'Smazat obor', text: 'Smazáním oboru se smažou i všechny jeho skupiny a lekce. Pokračovat?', yes: 'Ano, smazat obor' })) {
          await API.delSubject(d.dataset.delSubject); await reload('Obor byl smazán.'); refreshSite();
        }
        if (sv) {
          const tr = sv.closest('tr');
          await API.saveGroup(tr.dataset.gid, {
            teacher_id: tr.querySelector('[name=teacher]').value ? Number(tr.querySelector('[name=teacher]').value) : null,
            price: Number(tr.querySelector('[name=price]').value), capacity: Number(tr.querySelector('[name=capacity]').value)
          });
          this.ok('Skupina byla uložena.'); refreshSite();
        }
      } catch (er) { this.err(er.message); }
    };
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.account = new Account();
  window.account.init();
});