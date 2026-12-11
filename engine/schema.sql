-- TAX360 engine state. One row per post date is the whole point: the primary key
-- makes a second draft for the same day impossible.

CREATE TABLE IF NOT EXISTS posts (
  date            TEXT PRIMARY KEY,           -- YYYY-MM-DD (Eastern)
  type            TEXT NOT NULL,              -- tip | economic
  title           TEXT NOT NULL,
  slug            TEXT NOT NULL,
  ru              TEXT NOT NULL,              -- Telegram text (Telegram HTML)
  en              TEXT NOT NULL,              -- Facebook / website text (plain)
  source          TEXT,
  stats           TEXT,                       -- JSON [{n,l}] shown on the website page
  has_card        INTEGER NOT NULL DEFAULT 0,
  mode            TEXT NOT NULL DEFAULT 'live', -- live | test
  status          TEXT NOT NULL DEFAULT 'pending', -- pending | approved | skipped | expired | posted | failed
  token           TEXT NOT NULL,              -- capability in the review link
  warnings        TEXT,
  created_at      TEXT NOT NULL,
  edited_at       TEXT,
  decided_at      TEXT,
  review_email_at TEXT,
  review_attempts INTEGER NOT NULL DEFAULT 0,
  reminder_at     TEXT,
  tg_state        TEXT,                       -- NULL | sending | error | done | failed
  tg_at           TEXT,
  tg_attempts     INTEGER NOT NULL DEFAULT 0,
  tg_ids          TEXT,                       -- JSON {photo, text}
  tg_error        TEXT,
  tg_verified     INTEGER,
  fb_state        TEXT,
  fb_at           TEXT,
  fb_attempts     INTEGER NOT NULL DEFAULT 0,
  fb_id           TEXT,
  fb_error        TEXT,
  fb_verified     INTEGER,
  published_at    TEXT,
  drive_state     TEXT,                       -- NULL | done | failed
  drive_attempts  INTEGER NOT NULL DEFAULT 0,
  drive_doc_id    TEXT,
  drive_card_id   TEXT,
  drive_error     TEXT,
  site_state      TEXT,                       -- NULL | done | failed
  site_attempts   INTEGER NOT NULL DEFAULT 0,
  site_at         TEXT,
  site_verified   INTEGER,
  site_error      TEXT,
  final_email_at  TEXT,
  final_attempts  INTEGER NOT NULL DEFAULT 0,
  closed_at       TEXT                        -- nothing left to do for this row
);

CREATE TABLE IF NOT EXISTS cards  (date TEXT PRIMARY KEY, png BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS marks  (key TEXT PRIMARY KEY, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, date TEXT, kind TEXT NOT NULL, detail TEXT);
CREATE TABLE IF NOT EXISTS legacy (date TEXT PRIMARY KEY, title TEXT NOT NULL);  -- topics posted before this engine existed
CREATE INDEX IF NOT EXISTS posts_open ON posts (closed_at, date);
CREATE INDEX IF NOT EXISTS events_at ON events (at);
