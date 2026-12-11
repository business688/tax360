// Test rig: an in-memory database shaped like Cloudflare D1, a fake clock, and fake
// Telegram / Facebook / Google / website servers that record every call.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { Engine } from '../src/engine.js';
import worker from '../src/index.js';

class Stmt {
  constructor(db, sql, params = []) { this.db = db; this.sql = sql; this.params = params; }
  bind(...a) { return new Stmt(this.db, this.sql, a); }
  async first() { return this.db.prepare(this.sql).get(...this.params) ?? null; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.params) }; }
  async run() { const r = this.db.prepare(this.sql).run(...this.params); return { meta: { changes: Number(r.changes) } }; }
}
class D1 {
  constructor() { this.db = new DatabaseSync(':memory:'); this.db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')); }
  prepare(sql) { return new Stmt(this.db, sql); }
  async batch(list) { const out = []; this.db.exec('BEGIN'); try { for (const s of list) out.push(await s.run()); this.db.exec('COMMIT'); } catch (e) { this.db.exec('ROLLBACK'); throw e; } return out; }
}

export const KEY = 'ab'.repeat(32);
export const et = (date, hhmm) => new Date(`${date}T${hhmm}:00-05:00`);   // December = EST

export function png(w = 1080, h = 1350, size = 20000) {
  const b = new Uint8Array(size);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h);
  return b;
}

const RU = '<b>🎯 Бонус сотрудникам до конца года: когда его можно списать</b>\n\n' +
  'Если ваша компания работает по кассовому методу, бонус уменьшит налог за этот год только тогда, когда деньги реально выплачены до 31 декабря. ' +
  'При методе начисления правило другое: обязательство должно быть закреплено решением до конца года, а выплата сделана в течение двух с половиной месяцев. ' +
  'Владельцам с долей больше половины это послабление не подходит. Проверьте метод учета и дату выплаты уже сейчас.\n\n' +
  'Проконсультируйтесь со своим налоговым консультантом.\n\n#налоги #бизнес';
const EN = '🎯 Year-end bonus for your team: timing decides which year gets the deduction\n\n' +
  'On the cash method, a bonus lowers this year\'s tax only if the money is actually paid by December 31. ' +
  'On the accrual method the rule is different: the obligation must be fixed by year-end and paid within two and a half months. ' +
  'That grace period does not apply to owners holding more than half of the company. Check your method and your pay date now.\n\n' +
  'Talk to your tax advisor before acting.\n\n#TaxTips #SmallBusiness';

export const draft = (over = {}) => ({ type: 'tip', date: '2026-12-14', title: 'Year-end bonus timing decides the deduction year', ru: RU, en: EN, source: 'IRS Pub. 535', stats: [{ n: '2.5', l: 'months to pay on accrual' }], ...over });

export function world({ mode = 'live', connected = true } = {}) {
  const w = {
    now: et('2026-12-14', '08:30'), calls: [], mail: [], tg: [], fb: [], drive: [], sheet: [], channelPage: '', fbFeed: [],
    registry: [], on: {},           // w.on.telegram = (method, body) => response override (or undefined)
    env: { DB: new D1(), MASTER_KEY: KEY, ADMIN_KEY: 'admin-key', DRAFT_KEY: 'draft-key', BASE_URL: 'https://shdadvisory.com' },
  };
  const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  let n = 0;
  w.fetch = async (url, init = {}) => {
    const u = new URL(String(url)), method = init.method || 'GET';
    w.calls.push(`${method} ${u.host}${u.pathname}`);
    if (u.host === 'oauth2.googleapis.com') return w.on.googleToken ? w.on.googleToken() : J({ access_token: 'at', expires_in: 3600 });
    if (u.host === 'gmail.googleapis.com') {
      if (w.on.gmail) { const r = w.on.gmail(); if (r) return r; }
      const raw = Buffer.from(JSON.parse(init.body).raw, 'base64url').toString();
      const subj = Buffer.from(raw.match(/Subject: =\?UTF-8\?B\?(.*?)\?=/)[1], 'base64').toString();
      const body = Buffer.from(raw.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString();
      w.mail.push({ subject: subj, body });
      return J({ id: 'm' + ++n });
    }
    if (u.host === 'www.googleapis.com' && u.pathname === '/drive/v3/files' && method === 'GET') {
      const name = decodeURIComponent(u.searchParams.get('q')).match(/name = '(.*?)' and/)[1].replace(/\\'/g, "'");
      const hit = w.drive.find((f) => f.name === name);
      return J({ files: hit ? [hit] : [] });
    }
    if (u.host === 'www.googleapis.com' && u.pathname === '/drive/v3/files' && method === 'POST') {
      if (w.on.drive) { const r = w.on.drive(); if (r) return r; }
      const f = { id: 'folder' + ++n, name: JSON.parse(init.body).name, folder: true }; w.drive.push(f); return J(f);
    }
    if (u.host === 'www.googleapis.com' && u.pathname === '/upload/drive/v3/files') {
      if (w.on.drive) { const r = w.on.drive(); if (r) return r; }
      const text = Buffer.from(await init.body.arrayBuffer()).toString('latin1');
      const f = { id: 'file' + '0'.repeat(20) + ++n, name: Buffer.from(JSON.parse(text.split('\r\n\r\n')[1].split('\r\n--')[0]).name, 'latin1').toString() }; w.drive.push(f); return J(f);
    }
    if (u.host === 'www.googleapis.com' && u.pathname.endsWith('/permissions')) { w.drive.find((f) => u.pathname.includes(f.id)).shared = true; return J({}); }
    if (u.host === 'www.googleapis.com' && u.pathname.endsWith('/userinfo')) return J({ email: 'owner@example.com' });
    if (u.host === 'sheets.googleapis.com') {
      if (u.pathname.endsWith(':batchUpdate')) {
        if (w.on.sheet) { const r = w.on.sheet(); if (r) return r; }
        w.sheet.push(JSON.parse(init.body)); w.registry.push({ date: w.sheet.at(-1).requests.at(-1).updateCells.rows[0].values[0].userEnteredValue.stringValue, img: 'card.png' }); return J({});
      }
      if (u.pathname.endsWith('/values:batchGet')) return J({ valueRanges: [{ values: [['date', 46300, 46302]] }, { values: [['date', '2026-12-09', '2026-12-11']] }] });
      return J({ spreadsheetId: 'x', sheets: [{ properties: { sheetId: 1631700613, title: 'Untitled', gridProperties: { rowCount: 1000 } } }, { properties: { sheetId: 360360, title: 'posts', gridProperties: { rowCount: 1000 } } }] });
    }
    if (u.host === 'api.telegram.org') {
      const tm = u.pathname.split('/').pop();
      const body = init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '<file>'])) : JSON.parse(init.body || '{}');
      if (w.on.telegram) { const r = await w.on.telegram(tm, body); if (r) return r; }
      if (tm === 'getMe') return J({ ok: true, result: { username: 'tax360bot' } });
      if (tm === 'getChat') return J({ ok: true, result: { title: 'TAX360' } });
      w.tg.push({ method: tm, ...body });
      if (String(body.chat_id).startsWith('@')) w.channelPage += `<div class="tgme_widget_message">${body.caption || body.text || ''}</div>`;
      return J({ ok: true, result: { message_id: 100 + w.tg.length } });
    }
    if (u.host === 't.me') return w.on.channel ? w.on.channel() : new Response(`<html><div class="tgme_widget_message">older post</div>${w.channelPage}</html>`);
    if (u.host === 'graph.facebook.com') {
      if (method === 'POST') {
        const body = Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '<file>']));
        if (w.on.facebook) { const r = await w.on.facebook(u.pathname, body); if (r) return r; }
        const id = '376797925519704_' + (900 + w.fb.length);
        w.fb.push({ path: u.pathname, ...body, id });
        if (body.published === 'true') w.fbFeed.unshift({ id, message: body.caption || body.message });
        return J(body.published === 'true' ? { id: 'ph' + w.fb.length, post_id: id } : { id: 'ph' + w.fb.length });
      }
      if (u.pathname.endsWith('/published_posts')) return w.on.fbFeed ? w.on.fbFeed() : J({ data: w.fbFeed });
      return J({ id: u.pathname.slice(1), name: 'TAX360' });
    }
    if (u.host === 'shdadvisory.com' && u.pathname === '/insights/registry.json') return J(w.registry);
    throw new Error('unexpected fetch in test: ' + url);
  };
  w.engine = () => new Engine(w.env, { fetch: w.fetch, now: () => new Date(w.now) });
  w.at = (date, hhmm) => { w.now = et(date, hhmm); };
  w.tick = async (times = 1, stepS = 60) => { for (let i = 0; i < times; i++) { await w.engine().tick(); w.now = new Date(+w.now + stepS * 1000); } };
  w.post = (date = '2026-12-14') => w.engine().store.post(date);
  w.events = async () => (await w.engine().store.recentEvents(200)).reverse().map((e) => `${e.kind}${e.detail ? ': ' + e.detail : ''}`);
  // Calls the Worker's HTTP handler the way Cloudflare would, with the fake servers behind it.
  w.http = async (path, init = {}) => {
    const real = globalThis.fetch, waits = [];
    globalThis.fetch = w.fetch;
    try {
      const r = await worker.fetch(new Request('https://shdadvisory.com' + path, { redirect: 'manual', ...init }), w.env, { waitUntil: (p) => waits.push(p) });
      await Promise.all(waits);
      return r;
    } finally { globalThis.fetch = real; }
  };
  w.setup = async () => {
    const s = w.engine().store;
    await s.set('mode', mode);
    if (connected) {
      await s.set('tg_token', '123:abc'); await s.set('tg_owner_chat', '555'); await s.set('fb_page_token', 'fbtoken');
      await s.set('g_refresh', 'refresh'); await s.set('g_client_id', 'cid'); await s.set('g_client_secret', 'cs'); await s.set('g_email', 'owner@example.com');
    }
    return w;
  };
  return w.setup();
}
