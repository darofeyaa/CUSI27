-- Referenční schéma (PostgreSQL). Aplikace dnes běží na SQLite (node:sqlite) a stejné změny
-- provede idempotentně sama při startu (viz script.js, sekce „Migrace“ a „Migrace v6“).

CREATE TABLE roles (
  id   SMALLINT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,          -- student | teacher | admin
  name TEXT NOT NULL
);
INSERT INTO roles VALUES (1,'student','Žák'), (2,'teacher','Učitel'), (3,'admin','Administrátor');

CREATE TABLE cities (
  id   SERIAL PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL
);
INSERT INTO cities (slug, name) VALUES ('praha','Praha'),('brno','Brno'),('ostrava','Ostrava'),('plzen','Plzeň'),('olomouc','Olomouc'),('ceske-budejovice','České Budějovice');

CREATE TABLE users (
  id                SERIAL PRIMARY KEY,
  google_sub        TEXT UNIQUE,
  email             TEXT UNIQUE,
  phone             TEXT UNIQUE,                 -- E.164, např. +420777123456
  password_hash     TEXT,                        -- bcrypt; NULL u účtů jen přes Google
  first_name        TEXT NOT NULL DEFAULT '',
  last_name         TEXT NOT NULL DEFAULT '',
  full_name         TEXT NOT NULL DEFAULT '',
  avatar_url        TEXT,
  role_id           SMALLINT NOT NULL REFERENCES roles(id) DEFAULT 1,
  email_verified    BOOLEAN NOT NULL DEFAULT FALSE,
  phone_verified    BOOLEAN NOT NULL DEFAULT FALSE,
  profile_completed BOOLEAN NOT NULL DEFAULT FALSE,   -- FALSE = kabinet žáka je zamčený, zobrazí se jen anketa
  experience_years  SMALLINT,                         -- NOVÉ: praxe lektora ve výuce (karta lektora v detailu kurzu)
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (google_sub IS NOT NULL OR email IS NOT NULL OR phone IS NOT NULL)
);

-- Datum narození se ukládá jako DATE (v UI se zadává a zobrazuje jako DD.MM.RRRR)
CREATE TABLE children_profiles (
  user_id       INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  child_name    TEXT NOT NULL DEFAULT '',
  date_of_birth DATE,
  city_id       INT REFERENCES cities(id),
  format        TEXT CHECK (format IN ('online','onsite'))
);

CREATE TABLE pending_registrations (
  channel       TEXT NOT NULL CHECK (channel IN ('email','phone')),
  identifier    TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  code_hash     TEXT NOT NULL,
  attempts      INT NOT NULL DEFAULT 0,
  expires_at    BIGINT NOT NULL,
  last_sent_at  BIGINT NOT NULL,
  PRIMARY KEY (channel, identifier)
);

CREATE TABLE subjects (
  id       SERIAL PRIMARY KEY,
  slug     TEXT UNIQUE NOT NULL,
  title    TEXT NOT NULL,
  category TEXT,                                   -- sport | subjects | languages | music | creative | coding | other
  formats  TEXT NOT NULL DEFAULT 'both' CHECK (formats IN ('group','solo','both')),
  opens_on DATE                                    -- plánovaný start kurzu („Otevíráme 20. 11.“); bez skupin = „Zatím není otevřeno“
);

-- Odběr upozornění na otevření plánovaného kurzu (veřejný formulář)
CREATE TABLE course_notifications (
  id         SERIAL PRIMARY KEY,
  subject_id INT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (subject_id, email)
);

CREATE TABLE groups (
  id         SERIAL PRIMARY KEY,
  subject_id INT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  teacher_id INT REFERENCES users(id) ON DELETE SET NULL,
  title      TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('group','solo')),
  format     TEXT NOT NULL CHECK (format IN ('online','onsite')),
  city_id    INT REFERENCES cities(id),
  age_min    SMALLINT NOT NULL,
  age_max    SMALLINT NOT NULL,
  capacity   SMALLINT NOT NULL DEFAULT 10,
  price      INT NOT NULL,
  grade_min  SMALLINT,
  grade_max  SMALLINT,
  CHECK (format = 'online' OR city_id IS NOT NULL)
);
CREATE INDEX ON groups (format, city_id, age_min, age_max);

-- NOVÉ: sport (subjects.category = 'sport') se vyučuje pouze prezenčně
CREATE FUNCTION groups_sport_onsite_only() RETURNS trigger AS $$
BEGIN
  IF NEW.format = 'online' AND (SELECT category FROM subjects WHERE id = NEW.subject_id) = 'sport' THEN
    RAISE EXCEPTION 'Sport lze vyučovat pouze prezenčně.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_groups_sport_onsite BEFORE INSERT OR UPDATE OF format, subject_id ON groups
  FOR EACH ROW EXECUTE FUNCTION groups_sport_onsite_only();

CREATE TABLE group_students (
  group_id   INT REFERENCES groups(id) ON DELETE CASCADE,
  user_id    INT REFERENCES users(id) ON DELETE CASCADE,
  joined_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE schedule (
  id         SERIAL PRIMARY KEY,
  group_id   INT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  starts_at  TIMESTAMPTZ NOT NULL,
  ends_at    TIMESTAMPTZ NOT NULL,
  room       TEXT,
  online_url TEXT,
  changed_by INT REFERENCES users(id),
  is_extra   BOOLEAN NOT NULL DEFAULT FALSE,          -- NOVÉ: mimořádná lekce přidaná učitelem
  CHECK (ends_at > starts_at)
);
CREATE INDEX ON schedule (starts_at);

CREATE TABLE materials (
  id          SERIAL PRIMARY KEY,
  subject_id  INT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  group_id    INT REFERENCES groups(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('pdf','link','video','homework')),
  url         TEXT NOT NULL,
  uploaded_by INT NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Konverzace = skupina + žák; read_at = přečteno protistranou (odznak nových zpráv)
CREATE TABLE messages (
  id         BIGSERIAL PRIMARY KEY,
  group_id   INT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  student_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_id  INT NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at    TIMESTAMPTZ
);
CREATE INDEX ON messages (group_id, student_id, created_at);
CREATE INDEX ON messages (read_at) WHERE read_at IS NULL;

CREATE TABLE attendance (
  schedule_id INT REFERENCES schedule(id) ON DELETE CASCADE,
  user_id     INT REFERENCES users(id) ON DELETE CASCADE,
  status      TEXT NOT NULL CHECK (status IN ('present','absent','excused')),
  PRIMARY KEY (schedule_id, user_id)
);

-- NOVÉ: centrální log notifikací (zvonek s červeným kroužkem)
--   žák:    změna rozvrhu, nový materiál, oznámení učitele, platba
--   učitel: nový žák ve skupině (enrollment), odhlášení žáka (cancellation), změna rozvrhu
CREATE TABLE notifications (
  id         BIGSERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('schedule','material','announcement','enrollment','cancellation','payment','system')),
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  link       TEXT,                                  -- odkaz v kabinetu, např. #/ucet/schedule
  is_read    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON notifications (user_id, is_read, created_at DESC);

-- NOVÉ: platby (doklad za měsíc a kurz; test = simulovaná úhrada bez platební brány)
CREATE TABLE payments (
  id         BIGSERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id   INT REFERENCES groups(id) ON DELETE SET NULL,
  title      TEXT NOT NULL,                         -- název kurzu v okamžiku vystavení
  period     TEXT NOT NULL,                         -- RRRR-MM
  amount     INT NOT NULL CHECK (amount >= 0),
  status     TEXT NOT NULL DEFAULT 'due' CHECK (status IN ('due','paid')),   -- Ke zaplacení / Zaplaceno
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at    TIMESTAMPTZ,
  method     TEXT,                                  -- 'test' | 'card' …
  UNIQUE (user_id, group_id, period)
);
CREATE INDEX ON payments (user_id, status, period);

-- Věk dítěte v dotazu (PostgreSQL): date_part('year', age(current_date, c.date_of_birth))