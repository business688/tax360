// All database access. Every state change the engine makes goes through here.
import { seal, unseal, toBytes } from './util.js';

const SECRET_KEYS = new Set(['tg_token', 'fb_page_token', 'fb_app_secret', 'g_client_secret', 'g_refresh', 'g_access']);

export class Store {
  constructor(env) {
    this.db = env.DB;
    this.master = env.MASTER_KEY;
    this.cache = new Map();
  }

  // ---- config ---------------------------------------------------------------
  async get(key) {
    if (this.cache.has(key)) return this.cache.get(key);
    const row = await this.db.prepare('SELECT value FROM config WHERE key = ?').bind(key).first();
    let v = row ? row.value : null;
    if (v != null && SECRET_KEYS.has(key)) {
      try { v = await unseal(this.master, v); } catch { v = null; }
    }
    this.cache.set(key, v);
    return v;
  }

  async set(key, value) {
    this.cache.delete(key);
    if (value == null || value === '') {
      await this.db.prepare('DELETE FROM config WHERE key = ?').bind(key).run();
      return;
    }
    const v = SECRET_KEYS.has(key) ? await seal(this.master, String(value)) : String(value);
    await this.db.prepare('INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(key, v).run();
  }

  async mode() { return (await this.get('mode')) === 'live' ? 'live' : 'test'; }

  // ---- once-only markers -----------------------------------------------------
  // Returns true only for the caller that sets the mark, so "do this once" is race-free.
  async mark(key, at) {
    const r = await this.db.prepare('INSERT OR IGNORE INTO marks (key, at) VALUES (?, ?)').bind(key, at).run();
    return r.meta.changes === 1;
  }
  async unmark(key) { await this.db.prepare('DELETE FROM marks WHERE key = ?').bind(key).run(); }
  async hasMark(key) { return !!(await this.db.prepare('SELECT 1 AS x FROM marks WHERE key = ?').bind(key).first()); }

  async event(date, kind, detail, at = new Date().toISOString()) {
    await this.db.prepare('INSERT INTO events (at, date, kind, detail) VALUES (?, ?, ?, ?)')
      .bind(at, date || null, kind, detail == null ? null : String(detail).slice(0, 1500)).run();
  }
  async recentEvents(n = 60) {
    return (await this.db.prepare('SELECT at, date, kind, detail FROM events ORDER BY id DESC LIMIT ?').bind(n).all()).results;
  }

  // ---- posts ----------------------------------------------------------------
  post(date) { return this.db.prepare('SELECT * FROM posts WHERE date = ?').bind(date).first(); }
  postByToken(token) { return this.db.prepare('SELECT * FROM posts WHERE token = ?').bind(token).first(); }
  async openPosts() {
    return (await this.db.prepare('SELECT * FROM posts WHERE closed_at IS NULL ORDER BY date').all()).results;
  }
  async postsBetween(from, to) {
    return (await this.db.prepare('SELECT * FROM posts WHERE date >= ? AND date <= ? ORDER BY date').bind(from, to).all()).results;
  }

  // Insert a draft. Returns false when a row for that date already exists.
  async insertPost(p) {
    const r = await this.db.prepare(
      `INSERT OR IGNORE INTO posts (date, type, title, slug, ru, en, source, stats, has_card, mode, status, token, warnings, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`)
      .bind(p.date, p.type, p.title, p.slug, p.ru, p.en, p.source || null, p.stats || null, p.has_card ? 1 : 0,
        p.mode, p.token, p.warnings || null, p.created_at).run();
    return r.meta.changes === 1;
  }

  async deletePost(date) {
    await this.db.batch([
      this.db.prepare('DELETE FROM posts WHERE date = ?').bind(date),
      this.db.prepare('DELETE FROM cards WHERE date = ?').bind(date),
    ]);
  }

  // Plain field update.
  async update(date, fields) {
    const keys = Object.keys(fields);
    if (!keys.length) return;
    await this.db.prepare(`UPDATE posts SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE date = ?`)
      .bind(...keys.map((k) => fields[k]), date).run();
  }

  // Guarded update: applies only while `where` (raw SQL on the row) still holds.
  // Returns true if this caller made the change. This is the lock that stops two
  // runs (cron tick + Approve click) from sending the same post twice.
  async claim(date, fields, where, params = []) {
    const keys = Object.keys(fields);
    const r = await this.db.prepare(`UPDATE posts SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE date = ? AND (${where})`)
      .bind(...keys.map((k) => fields[k]), date, ...params).run();
    return r.meta.changes === 1;
  }

  async putCard(date, bytes) {
    await this.db.prepare('INSERT INTO cards (date, png) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET png = excluded.png')
      .bind(date, bytes).run();
  }
  async card(date) {
    const row = await this.db.prepare('SELECT png FROM cards WHERE date = ?').bind(date).first();
    return row ? toBytes(row.png) : null;
  }

  // Titles used in the last `days` days (engine posts that went out + pre-engine history).
  async recentTitles(sinceDate) {
    const a = (await this.db.prepare(
      // Every live draft counts, including ones that expired or were skipped: a topic the
      // owner already saw must not come back as a "new" draft.
      "SELECT date, title FROM posts WHERE date >= ? AND mode = 'live'").bind(sinceDate).all()).results;
    const b = (await this.db.prepare('SELECT date, title FROM legacy WHERE date >= ?').bind(sinceDate).all()).results;
    const seen = new Set(a.map((x) => x.date));
    return [...a, ...b.filter((x) => !seen.has(x.date))].sort((x, y) => (x.date < y.date ? 1 : -1));
  }
}
