// The whole TAX360 process as one state machine.
//
//   draft arrives -> pending --(owner approves)--> approved --(12:00 PM ET)--> posted
//                      |                              |
//                      +--> skipped / expired         +--> failed (both channels refused)
//
// tick() runs every minute and moves each open post one step. Every step is safe to
// repeat: a send is claimed in the database first, so two runs can never both post.
import {
  et, HM, isDate, addDays, expectedType, niceDate, slugify, pngInfo, plainText, telegramHtmlProblems,
  telegramSafe, titleSimilarity, subjectKeys, fingerprint, wordCount, randomHex, safeFetch, esc, renderTgHtml,
} from './util.js';
import { Store } from './store.js';
import { Telegram, channelShows } from './telegram.js';
import { Facebook } from './facebook.js';
import { Google } from './google.js';
import * as pages from './pages.js';

export const T = { HEALTH: HM(7), MISSING: HM(9, 45), REMIND: HM(11, 30), POST: HM(12), SCORE: HM(17), CUTOFF: HM(20) };
const MAX_SEND = 4;        // attempts per channel
const MAX_SIDE = 6;        // attempts for email / Drive / website steps
const IN_FLIGHT_S = 90;    // a send younger than this is assumed to be still running
const GIVE_UP_S = 900;     // how long to keep looking for a post whose outcome is unknown
const SITE_WAIT_S = 100;   // the site re-reads the sheet about once a minute
const SITE_GIVE_UP_S = 900;

const DEFAULTS = {
  sheet_id: '1Lao9ikct0fcHvZTfocKk2-C26kllnZtwEs6mGsue4x0', feed_gid: '1631700613', posts_gid: '360360',
  tg_channel: '@tax360advisory', fb_page_id: '376797925519704',
};
const LIMITS = { tip: { ru: [35, 180], en: [35, 230] }, special: { ru: [20, 280], en: [20, 450] }, economic: { ru: [100, 300], en: [180, 480] } };
const iso = (d) => d.toISOString();
const ageS = (now, at) => (at ? (now - new Date(at)) / 1000 : Infinity);
const terminal = (s) => s === 'done' || s === 'failed';

// ---- draft checks ---------------------------------------------------------------

function textProblems(f, type, problems, warnings) {
  const lim = LIMITS[type] || LIMITS.tip;
  if (!f.title || f.title.length < 8 || f.title.length > 90) problems.push('title must be 8 to 90 characters');
  if (!f.ru) problems.push('ru (Russian Telegram text) is missing');
  else {
    if ((f.ru.match(/[Ѐ-ӿ]/g) || []).length < 80) problems.push('ru does not look like Russian text');
    problems.push(...telegramHtmlProblems(f.ru).map((x) => 'ru: ' + x));
    if (plainText(f.ru).length > 3900) problems.push('ru is too long for one Telegram message (max 3,900 characters)');
    const n = wordCount(f.ru);
    if (n < lim.ru[0] || n > lim.ru[1]) problems.push(`ru has ${n} words; a ${type} post needs ${lim.ru[0]} to ${lim.ru[1]}`);
    if (!/консультант/i.test(f.ru)) warnings.push('Russian text has no "consult your tax advisor" line.');
  }
  if (!f.en) problems.push('en (English Facebook text) is missing');
  else {
    if (/<\/?[a-z][^>]*>/i.test(f.en)) problems.push('en must be plain text with no HTML tags');
    const n = wordCount(f.en);
    if (n < lim.en[0] || n > lim.en[1]) problems.push(`en has ${n} words; a ${type} post needs ${lim.en[0]} to ${lim.en[1]}`);
    if (!/tax advis/i.test(f.en)) warnings.push('English text has no "talk to your tax advisor" line.');
    const tags = (f.en.match(/(^|\s)#[A-Za-z]\w+/g) || []).length;
    if (tags < 2 || tags > 3) warnings.push(`English text has ${tags} hashtags (house style is 2 or 3).`);
  }
  if (/\bCPA\b/.test(`${f.title} ${f.ru} ${f.en}`)) problems.push('the word "CPA" is not allowed; say "tax advisor"');
}

export function checkDraft(meta, card, ctx) {
  const problems = [], warnings = [];
  const str = (v) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '');
  const f = { type: str(meta.type) || 'tip', date: str(meta.date) || ctx.today, title: str(meta.title), ru: str(meta.ru), en: str(meta.en), source: str(meta.source).slice(0, 600) };
  if (!['tip', 'economic', 'special'].includes(f.type)) problems.push('type must be tip, economic or special');

  if (!isDate(f.date)) problems.push('date must be YYYY-MM-DD');
  else {
    if (f.date < ctx.today) problems.push(`date ${f.date} is in the past (today is ${ctx.today} Eastern)`);
    if (f.date > addDays(ctx.today, 14)) problems.push('date is more than 14 days ahead');
    if (f.date === ctx.today && ctx.hm >= T.CUTOFF) problems.push('it is past 8:00 PM Eastern; too late to post today');
    if (ctx.mode === 'live' && f.type !== 'special') {
      const want = expectedType(f.date);
      if (want === 'none') problems.push(`${f.date} is not a posting day (Mon/Wed/Fri). Use type "special" only if the owner asked for an extra post`);
      else if (want !== f.type) problems.push(`${f.date} is a${want === 'economic' ? 'n economic update' : ' tax tip'} day, but the draft type is "${f.type}"`);
    }
  }
  textProblems(f, f.type, problems, warnings);

  if (card) {
    const info = pngInfo(card);
    if (!info) problems.push('card is not a PNG image');
    else if (f.type === 'tip' && (info.width !== 1080 || info.height !== 1350)) problems.push(`card is ${info.width}x${info.height}; a tip card must be exactly 1080x1350`);
    else if (info.width < 1000 || info.width > 2400 || info.height < 1000 || info.height > 3000) problems.push(`card is ${info.width}x${info.height}; expected about 1080x1350`);
    if (card.length < 15000) problems.push('card file is suspiciously small (under 15 KB); it is probably blank');
    if (card.length > 1500000) problems.push('card file is over 1.5 MB; save it smaller');
  } else if (meta.no_card !== true) {
    problems.push('card is missing. Send the PNG, or set "no_card": true to post text only');
  } else warnings.push('No card was attached: this posts as text only.');

  let stats = null;
  if (meta.stats != null && meta.stats !== '') {
    let s = meta.stats;
    if (typeof s === 'string') { try { s = JSON.parse(s); } catch { s = null; } }
    if (!Array.isArray(s) || s.length > 3 || s.some((x) => !x || x.n == null || x.l == null)) problems.push('stats must be a list of up to 3 items like {"n":"$2,500","l":"what it is"}');
    else stats = JSON.stringify(s.map((x) => ({ n: String(x.n), l: String(x.l) })));
  }

  if (f.type === 'tip' && f.title) {
    const others = (ctx.recent || []).filter((r) => r.date !== f.date);
    const hit = others.find((r) => titleSimilarity(r.title, f.title) >= 0.6);
    if (hit) problems.push(`topic repeats "${hit.title}" (${hit.date}); pick a topic not covered in the last 12 months`);
    else {
      // Same subject (form, code section or named rule), however it is worded.
      const mine = subjectKeys(f.title);
      for (const r of others) {
        const shared = [...subjectKeys(r.title)].filter((k) => mine.has(k));
        if (shared.length) {
          problems.push(`topic repeats "${r.title}" (${r.date}): same subject (${shared.join(', ')}). Pick a topic on a different form, rule or threshold, not a reworded version`);
          break;
        }
      }
    }
  }
  return { problems, warnings, fields: { ...f, stats } };
}

// ---- the engine -------------------------------------------------------------------

// Nothing has been sent for this row, or it is finished.
const idleRow = (p) => (!p.tg_state && !p.fb_state) || !!p.closed_at;
// Does this row hold its day? Once the program is live, a leftover test post does not:
// the drafting task is told the day is free, and a real draft replaces it.
const holdsDay = (p, mode) => !!p && !(mode === 'live' && p.mode === 'test' && idleRow(p));

export class Engine {
  constructor(env, deps = {}) {
    this.env = env;
    this.store = deps.store || new Store(env);
    this.f = deps.fetch || safeFetch;
    this.clock = deps.now || (() => new Date());
    this.google = new Google(this.store, this.f);
    this.base = (env.BASE_URL || 'https://shdadvisory.com').replace(/\/$/, '');
  }

  async cfg(key) { return (await this.store.get(key)) || DEFAULTS[key] || null; }
  urls(p) { return { review: `${this.base}/tax360/r/${p.token}`, card: `${this.base}/tax360/card/${p.token}.png` }; }
  siteUrl(p) { return `https://shdadvisory.com/insights/${p.date}-${p.slug}/`; }
  fbUrl(p) { const m = String(p.fb_id || '').match(/^(\d+)_(\d+)$/); return m && p.mode === 'live' ? `https://www.facebook.com/${m[1]}/posts/${m[2]}` : ''; }
  async owner() { return (await this.store.get('owner_email')) || (await this.store.get('g_email')); }
  log(date, kind, detail) { return this.store.event(date, kind, detail, iso(this.clock())); }

  // ---- messages to the owner ---------------------------------------------------
  async email(msg) {
    const to = await this.owner();
    if (!to) throw new Error('Google is not connected yet, so there is no address to email');
    await this.google.sendMail({ to, subject: msg.subject, html: msg.html });
  }

  async dm(html) {
    const token = await this.store.get('tg_token'), chat = await this.store.get('tg_owner_chat');
    if (!token || !chat) return false;
    return (await new Telegram(token, this.f).sendMessage(chat, html)).ok;
  }

  // One alert per key, ever. Email first; if email is down, the Telegram private chat.
  async alert(key, subject, lines, link) {
    if (!(await this.store.mark('alert:' + key, iso(this.clock())))) return;
    await this.log(null, 'alert', `${subject} | ${lines.join(' ')}`);
    try { await this.email(pages.alertEmail(subject, lines, link)); return; } catch (e) { await this.log(null, 'alert-email-failed', e.message); }
    const ok = await this.dm(pages.tgAlertText(subject, lines, link && link.href));
    if (!ok) { await this.log(null, 'alert-undelivered', subject); await this.store.unmark('alert:' + key); }
  }

  // ---- what the drafting task reads first ---------------------------------------
  async today() {
    const now = this.clock(), t = et(now);
    const post = await this.store.post(t.date);
    const last = await this.store.get('last_tick');
    const health = JSON.parse((await this.store.get('health')) || 'null');
    const mode = await this.store.mode();
    return {
      date: t.date, eastern_time: `${String(Math.floor(t.hm / 60)).padStart(2, '0')}:${String(t.hm % 60).padStart(2, '0')}`,
      mode, paused: !!(await this.store.get('paused')),
      expected: expectedType(t.date),
      draft: holdsDay(post, mode) ? { status: post.status, title: post.title, mode: post.mode } : null,
      too_late: t.hm >= T.CUTOFF,
      scheduler_ok: !!last && ageS(now, last) < 300,
      connections_ok: health ? health.ok : null, connection_problems: health ? health.problems : [],
      recent_titles: await this.store.recentTitles(addDays(t.date, -365)),
    };
  }

  // ---- 1. a draft arrives ----------------------------------------------------------
  async intake(meta, card) {
    const now = this.clock(), t = et(now), mode = await this.store.mode();
    const recent = await this.store.recentTitles(addDays(t.date, -365));
    const { problems, warnings, fields } = checkDraft(meta || {}, card, { today: t.date, hm: t.hm, mode, recent });
    if (problems.length) {
      await this.log(fields.date, 'draft-rejected', problems.join(' | '));
      return { status: 422, body: { ok: false, error: 'rejected', problems } };
    }
    const existing = await this.store.post(fields.date);
    if (existing) {
      const replaceable = idleRow(existing) && (existing.mode === 'test' || existing.status === 'skipped');
      if (!replaceable) {
        return { status: 409, body: { ok: false, error: 'exists', message: `A draft for ${fields.date} already exists (${existing.status}). Nothing was changed.`, draft: { status: existing.status, title: existing.title } } };
      }
      await this.store.deletePost(fields.date);
      await this.log(fields.date, 'draft-replaced', `${existing.mode}/${existing.status}: ${existing.title}`);
    }
    const post = {
      ...fields, slug: slugify(fields.title), has_card: !!card, mode, token: randomHex(20),
      warnings: warnings.join('\n') || null, created_at: iso(now),
    };
    if (!(await this.store.insertPost(post))) return { status: 409, body: { ok: false, error: 'exists', message: 'Another draft for this date arrived at the same moment.' } };
    try { if (card) await this.store.putCard(post.date, card); } catch (e) {
      await this.store.deletePost(post.date);
      return { status: 500, body: { ok: false, error: 'storage', message: 'Could not store the card: ' + e.message } };
    }
    await this.log(post.date, 'draft-accepted', `${mode} ${post.type}: ${post.title}`);
    const sent = await this.sendReview(await this.store.post(post.date));
    return { status: 201, body: { ok: true, date: post.date, mode, status: 'pending', review_email_sent: sent, warnings } };
  }

  // ---- 2. the review email -----------------------------------------------------------
  async sendReview(p) {
    const now = this.clock();
    try {
      await this.email(pages.reviewEmail(p, this.urls(p), et(now)));
      await this.store.update(p.date, { review_email_at: iso(now) });
      await this.log(p.date, 'review-email-sent', null);
      return true;
    } catch (e) {
      const n = p.review_attempts + 1;
      await this.store.update(p.date, { review_attempts: n });
      await this.log(p.date, 'review-email-failed', e.message);
      if (n === 3 && (await this.store.mark('alert:review-dm:' + p.date, iso(now)))) {
        // Email is down: hand the approval link over Telegram so the day is not lost.
        await this.dm(pages.tgAlertText(`The review email for ${niceDate(p.date)} could not be sent (${e.message}).`, ['Open this link to approve or skip:'], this.urls(p).review));
      }
      return false;
    }
  }

  // ---- 3. the owner decides ------------------------------------------------------------
  // action: save | approve | skip. Returns { post, flash?, error? }.
  async decide(token, action, edits) {
    const now = this.clock();
    let p = await this.store.postByToken(token);
    if (!p) return { post: null };
    if (p.status === 'pending' && edits && (action === 'save' || action === 'approve')) {
      const f = { title: (edits.title || '').trim(), ru: (edits.ru || '').replace(/\r\n/g, '\n').trim(), en: (edits.en || '').replace(/\r\n/g, '\n').trim() };
      if (f.title !== p.title || f.ru !== p.ru || f.en !== p.en) {
        const problems = [];
        textProblems(f, 'special', problems, []);   // owner edits get the loose length limits
        if (problems.length) return { post: p, error: 'Not saved:\n' + problems.join('\n') };
        await this.store.claim(p.date, { title: f.title, slug: slugify(f.title), ru: f.ru, en: f.en, edited_at: iso(now) }, "status = 'pending'");
        await this.log(p.date, 'edited', null);
        p = await this.store.post(p.date);
      }
    }
    if (action === 'save') return { post: p, flash: 'Edits saved. Not approved yet.' };
    if (action === 'approve') {
      const t = et(now);
      if (p.status === 'pending' && (p.date < t.date || (p.date === t.date && t.hm >= T.CUTOFF))) return { post: p, error: 'Too late: the 8:00 PM ET cut-off for this post has passed.' };
      if (await this.store.claim(p.date, { status: 'approved', decided_at: iso(now) }, "status = 'pending'")) await this.log(p.date, 'approved', null);
      return { post: await this.store.post(p.date) };
    }
    if (action === 'skip') {
      if (await this.store.claim(p.date, { status: 'skipped', decided_at: iso(now) }, "status = 'pending' OR (status = 'approved' AND tg_state IS NULL AND fb_state IS NULL)")) await this.log(p.date, 'skipped', null);
      else if (p.status !== 'skipped') return { post: await this.store.post(p.date), error: 'Too late to cancel: posting has already started.' };
      return { post: await this.store.post(p.date) };
    }
    return { post: p };
  }

  // ---- every minute ------------------------------------------------------------------
  async tick() {
    const now = this.clock(), t = et(now);
    await this.store.set('last_tick', iso(now));
    const live = (await this.store.mode()) === 'live';
    if (live && !(await this.store.get('paused'))) await this.checkMissing(t).catch((e) => this.log(t.date, 'error', 'checkMissing: ' + e.message));
    for (const p of await this.store.openPosts()) {
      try { await this.advance(p.date); } catch (e) { await this.log(p.date, 'error', (e && e.stack ? e.stack : String(e)).slice(0, 600)); }
    }
    await this.housekeeping(t, live).catch((e) => this.log(t.date, 'error', 'housekeeping: ' + e.message));
  }

  async checkMissing(t) {
    const want = expectedType(t.date);
    if (want === 'none' || t.hm < T.MISSING || t.hm >= T.CUTOFF) return;
    if (holdsDay(await this.store.post(t.date), await this.store.mode())) return;
    await this.alert('missing:' + t.date, `No draft arrived for ${niceDate(t.date)}`, [
      `Today is a${want === 'economic' ? 'n economic update' : ' tax tip'} day, but the drafting task has not delivered a draft by 9:45 AM ET.`,
      'Nothing will post today unless a draft arrives. To fix it, open Claude and say: "Draft today\'s TAX360 post."',
    ]);
  }

  // Moves one post a step forward. Reads the row fresh so it always acts on current state.
  async advance(date) {
    const now = this.clock(), t = et(now);
    const p = await this.store.post(date);
    if (!p || p.closed_at) return;
    const past = p.date < t.date, isToday = p.date === t.date, test = p.mode === 'test';

    if (p.status === 'pending') {
      if (past || (isToday && t.hm >= T.CUTOFF)) {
        if (await this.store.claim(p.date, { status: 'expired', decided_at: iso(now) }, "status = 'pending'")) await this.log(p.date, 'expired', 'not approved by 8:00 PM ET');
        return;
      }
      if (!p.review_email_at) {
        // every minute at first, then every ten minutes until the cut-off
        if (p.review_attempts < MAX_SIDE || t.hm % 10 === 0) await this.sendReview(p);
        return;
      }
      if (!test && isToday && t.hm >= T.REMIND && t.hm < T.POST && !p.reminder_at) {
        if (!(await this.store.claim(p.date, { reminder_at: iso(now) }, "reminder_at IS NULL AND status = 'pending'"))) return;
        try { await this.email(pages.reviewEmail(p, this.urls(p), t, true)); await this.log(p.date, 'reminder-sent', null); } catch (e) {
          await this.store.update(p.date, { reminder_at: null });
          await this.log(p.date, 'reminder-failed', e.message);
        }
      }
      return;
    }

    if (p.status === 'approved') {
      if (!p.tg_state && !p.fb_state) {
        if (past || (isToday && t.hm >= T.CUTOFF)) {
          if (await this.store.claim(p.date, { status: 'expired', decided_at: iso(now) }, "status = 'approved' AND tg_state IS NULL AND fb_state IS NULL")) {
            await this.alert('window:' + p.date, `Approved post for ${niceDate(p.date)} was not posted`, ['It was approved but the posting window (12:00 PM to 8:00 PM ET) passed before it could go out. Nothing was posted.']);
          }
          return;
        }
        if (!test && !(isToday && t.hm >= T.POST)) return;       // approved, waiting for noon
      }
      return this.publish(p);
    }
    return this.finalize(p);
  }

  // ---- 4. posting -----------------------------------------------------------------------
  async publish(p) {
    const results = await Promise.allSettled([this.stepTelegram(p), this.stepFacebook(p)]);
    for (const r of results) if (r.status === 'rejected') await this.log(p.date, 'error', 'publish: ' + (r.reason && r.reason.message));
    const q = await this.store.post(p.date);
    if (!terminal(q.tg_state) || !terminal(q.fb_state)) return;
    const any = q.tg_state === 'done' || q.fb_state === 'done';
    const now = this.clock();
    if (!(await this.store.claim(q.date, { status: any ? 'posted' : 'failed', published_at: iso(now) }, "status = 'approved'"))) return;
    await this.log(q.date, any ? 'posted' : 'failed', `telegram=${q.tg_state} facebook=${q.fb_state}`);
    const bad = [q.tg_state === 'failed' && `Telegram: ${q.tg_error || 'failed'}`, q.fb_state === 'failed' && `Facebook: ${q.fb_error || 'failed'}`].filter(Boolean);
    if (bad.length) {
      await this.alert('publish:' + q.date, `${any ? 'One channel' : 'Both channels'} failed for ${niceDate(q.date)}`, [
        ...bad, 'The program has stopped trying, so nothing will post twice. Open the post page to see the details.',
      ], { href: this.urls(q).review, label: 'Open the post page' });
    }
  }

  async stepTelegram(p) {
    const now = this.clock(), test = p.mode === 'test';
    if (terminal(p.tg_state)) return;
    const fail = (msg) => this.store.claim(p.date, { tg_state: 'failed', tg_error: msg }, "tg_state IS NULL OR tg_state IN ('sending','error')");
    const token = await this.store.get('tg_token');
    const channel = await this.cfg('tg_channel');
    const chat = test ? await this.store.get('tg_owner_chat') : channel;
    if (!token || !chat) return fail(test ? 'Telegram is not connected (bot token or your private chat is missing)' : 'Telegram is not connected');
    const tg = new Telegram(token, this.f);
    const card = p.has_card ? await this.store.card(p.date) : null;
    const ru = telegramSafe(p.ru);
    const twoPart = !!card && plainText(ru).length > 1000;     // a photo caption holds 1,024 characters
    const ids = JSON.parse(p.tg_ids || '{}');
    const age = ageS(now, p.tg_at);

    if (p.tg_state === 'sending') {
      if (age < IN_FLIGHT_S) return;
      // The last attempt got no clear answer. Look at the channel before doing anything else.
      const canRead = !test && !(twoPart && ids.step === 'photo');
      const seen = canRead ? await channelShows(channel, fingerprint(p.ru), this.f) : null;
      if (seen === true) {
        await this.store.claim(p.date, { tg_state: 'done', tg_verified: 1, tg_error: null }, "tg_state = 'sending'");
        return this.log(p.date, 'telegram-confirmed', 'found on the channel after an unclear reply');
      }
      if (seen === false && age >= 120) {
        await this.store.claim(p.date, { tg_state: 'error' }, "tg_state = 'sending' AND tg_at = ?", [p.tg_at]);
        return this.log(p.date, 'telegram-not-on-channel', 'safe to retry');
      }
      if (age >= GIVE_UP_S) await fail('Telegram gave no confirmation and the channel could not be checked. Look at the channel before reposting by hand.');
      return;
    }

    if (p.tg_attempts >= MAX_SEND) return fail(p.tg_error || 'Telegram refused the post 4 times');
    if (p.tg_state === 'error' && age < 45 * p.tg_attempts) return;
    const step = twoPart && !ids.photo ? 'photo' : 'text';
    const at = iso(now);
    if (!(await this.store.claim(p.date, { tg_state: 'sending', tg_at: at, tg_attempts: p.tg_attempts + 1, tg_ids: JSON.stringify({ ...ids, step }) }, "tg_state IS NULL OR tg_state = 'error'"))) return;

    let r;
    if (!card) r = await tg.sendMessage(chat, ru);
    else if (!twoPart) r = await tg.sendPhoto(chat, card, ru);
    else {
      if (!ids.photo) {
        r = await tg.sendPhoto(chat, card);
        if (r.ok) { ids.photo = r.result.message_id; await this.store.update(p.date, { tg_ids: JSON.stringify({ ...ids, step: 'text' }), tg_at: iso(this.clock()) }); }
      }
      if (ids.photo) r = await tg.sendMessage(chat, ru);
    }
    if (r.ok) {
      ids.message = r.result.message_id; delete ids.step;
      await this.store.update(p.date, { tg_state: 'done', tg_ids: JSON.stringify(ids), tg_error: null, tg_at: iso(this.clock()) });
      return this.log(p.date, 'telegram-sent', `message ${ids.message}`);
    }
    await this.log(p.date, 'telegram-error', r.error);
    if (r.sent === 'no') {
      const hopeless = r.code === 401 || r.code === 403 || r.code === 404 || /can't parse entities/i.test(r.error);
      await this.store.update(p.date, { tg_state: hopeless ? 'failed' : 'error', tg_error: r.error });
    } else await this.store.update(p.date, { tg_error: r.error });    // stays "sending" until read back
  }

  async stepFacebook(p) {
    const now = this.clock(), test = p.mode === 'test';
    if (terminal(p.fb_state)) return;
    const fail = (msg) => this.store.claim(p.date, { fb_state: 'failed', fb_error: msg }, "fb_state IS NULL OR fb_state IN ('sending','error')");
    const token = await this.store.get('fb_page_token');
    if (!token) return fail('Facebook is not connected');
    const fb = new Facebook({ pageId: await this.cfg('fb_page_id'), token, version: await this.store.get('fb_api_version'), fetcher: this.f });
    const age = ageS(now, p.fb_at);

    if (p.fb_state === 'sending') {
      if (age < IN_FLIGHT_S) return;
      const seen = test ? { found: null } : await fb.findRecent(fingerprint(p.en));
      if (seen.found === true) {
        await this.store.claim(p.date, { fb_state: 'done', fb_id: seen.id, fb_verified: 1, fb_error: null }, "fb_state = 'sending'");
        return this.log(p.date, 'facebook-confirmed', 'found on the Page after an unclear reply');
      }
      if (seen.found === false && age >= 120) {
        await this.store.claim(p.date, { fb_state: 'error' }, "fb_state = 'sending' AND fb_at = ?", [p.fb_at]);
        return this.log(p.date, 'facebook-not-on-page', 'safe to retry');
      }
      if (age >= GIVE_UP_S || (test && age >= 120)) await fail('Facebook gave no confirmation and the Page could not be checked. Look at the Page before reposting by hand.');
      return;
    }

    if (p.fb_attempts >= MAX_SEND) return fail(p.fb_error || 'Facebook refused the post 4 times');
    if (p.fb_state === 'error' && age < 45 * p.fb_attempts) return;
    if (!(await this.store.claim(p.date, { fb_state: 'sending', fb_at: iso(now), fb_attempts: p.fb_attempts + 1 }, "fb_state IS NULL OR fb_state = 'error'"))) return;

    const card = p.has_card ? await this.store.card(p.date) : null;
    const r = card ? await fb.postPhoto(card, p.en, !test) : await fb.postText(p.en, !test);
    if (r.ok) {
      const id = r.result.post_id || r.result.id;
      await this.store.update(p.date, { fb_state: 'done', fb_id: id, fb_error: null, fb_at: iso(this.clock()) });
      return this.log(p.date, 'facebook-sent', id);
    }
    await this.log(p.date, 'facebook-error', r.error);
    if (r.sent === 'no') await this.store.update(p.date, { fb_state: r.auth ? 'failed' : 'error', fb_error: r.error });
    else await this.store.update(p.date, { fb_error: r.error });
  }

  // ---- 5. after posting: confirm, archive, website, one email -----------------------------
  async finalize(p) {
    const now = this.clock(), live = p.mode === 'live', posted = p.status === 'posted';
    const since = ageS(now, p.published_at || p.decided_at || p.created_at);
    const overdue = since > 7200;         // never let a post hang open for more than two hours

    // a) read both channels back
    if (posted && live && p.tg_state === 'done' && p.tg_verified == null) {
      const seen = await channelShows(await this.cfg('tg_channel'), fingerprint(p.ru), this.f);
      if (seen === true) await this.store.update(p.date, { tg_verified: 1 });
      else if (ageS(now, p.tg_at) > 300 || overdue) await this.store.update(p.date, { tg_verified: 0 });
      else return;
    }
    if (posted && p.fb_state === 'done' && p.fb_verified == null) {
      const fb = new Facebook({ pageId: await this.cfg('fb_page_id'), token: await this.store.get('fb_page_token'), version: await this.store.get('fb_api_version'), fetcher: this.f });
      const r = await fb.get(p.fb_id, 'id');
      if (r.ok) await this.store.update(p.date, { fb_verified: 1 });
      else if (ageS(now, p.fb_at) > 300 || overdue) await this.store.update(p.date, { fb_verified: 0 });
      else return;
    }
    p = await this.store.post(p.date);

    // b) Drive archive: every draft, posted or not
    if (!p.drive_state) {
      if (!(await this.google.configured())) await this.store.update(p.date, { drive_state: 'failed', drive_error: 'Google is not connected' });
      else {
        try {
          const ids = await this.archive(p);
          await this.store.update(p.date, { drive_state: 'done', drive_doc_id: ids.doc, drive_card_id: ids.card, drive_error: null });
          await this.log(p.date, 'drive-archived', ids.doc);
        } catch (e) {
          const n = p.drive_attempts + 1;
          await this.store.update(p.date, { drive_attempts: n, drive_error: e.message, ...(n >= MAX_SIDE || overdue ? { drive_state: 'failed' } : {}) });
          await this.log(p.date, 'drive-error', e.message);
          if (n < MAX_SIDE && !overdue) return;
        }
      }
      p = await this.store.post(p.date);
    }

    // c) website: add the row the site builds its Insights page from
    if (posted && live) {
      if (!p.site_state) {
        try {
          await this.google.writeFeed({
            sheetId: await this.cfg('sheet_id'), feedGid: await this.cfg('feed_gid'), postsGid: await this.cfg('posts_gid'),
            date: p.date, fbPostId: /^\d+_\d+$/.test(p.fb_id || '') ? p.fb_id : '', title: p.title, cardId: p.drive_card_id || '',
            fileName: p.has_card ? `tax360-${p.date}.png` : '', bodyEn: p.en, stats: p.stats || '',
          });
          await this.store.update(p.date, { site_state: 'done', site_at: iso(now), site_error: null });
          await this.log(p.date, 'website-row-written', null);
          return;                              // give the site a minute before checking the page
        } catch (e) {
          const n = p.site_attempts + 1;
          await this.store.update(p.date, { site_attempts: n, site_error: e.message, ...(n >= MAX_SIDE || overdue ? { site_state: 'failed' } : {}) });
          await this.log(p.date, 'website-error', e.message);
          if (n < MAX_SIDE && !overdue) return;
        }
      } else if (p.site_state === 'done' && p.site_verified == null) {
        const age = ageS(now, p.site_at);
        if (age < SITE_WAIT_S && !overdue) return;
        const seen = await this.siteShows(p);
        if (seen === true) { await this.store.update(p.date, { site_verified: 1 }); await this.log(p.date, 'website-confirmed', this.siteUrl(p)); }
        else if (age > SITE_GIVE_UP_S || overdue) await this.store.update(p.date, { site_verified: 0, site_error: 'The row was written but the page is not showing on the site.' });
        else return;
      }
      p = await this.store.post(p.date);
    }

    // d) one email with the result
    if (posted && !p.final_email_at) {      // a post that failed outright already raised an alert
      const report = this.report(p);
      try {
        await this.email(pages.postedEmail(p, report));
        await this.store.update(p.date, { final_email_at: iso(now) });
      } catch (e) {
        const n = p.final_attempts + 1;
        await this.store.update(p.date, { final_attempts: n });
        await this.log(p.date, 'final-email-failed', e.message);
        if (n < MAX_SIDE && !overdue) return;
        await this.dm(pages.tgAlertText(`Result for ${niceDate(p.date)} (email is down)`, report.rows.map((r) => `${r.ok === false ? 'FAILED' : 'ok'} - ${r.name}: ${r.text}`), this.urls(p).review));
        await this.store.update(p.date, { final_email_at: iso(now) });
      }
      const late = report.rows.filter((r) => r.ok === false && !r.channel);
      if (late.length && posted) await this.log(p.date, 'follow-up-problem', late.map((r) => r.name).join(', '));
    }
    await this.store.update(p.date, { closed_at: iso(now) });
    await this.log(p.date, 'closed', p.status);
  }

  report(p) {
    const live = p.mode === 'live', rows = [];
    const ch = (name, state, err, verified, okText, link) => rows.push({
      channel: true, name, ok: state === 'done' ? (verified === 0 ? null : true) : false, link: state === 'done' ? link : '',
      text: state === 'done' ? (verified === 0 ? 'sent, but could not be confirmed by reading it back - please take a look' : okText) : (err || 'failed'),
    });
    ch('Telegram', p.tg_state, p.tg_error, p.tg_verified, live ? 'posted to the channel and confirmed' : 'sent to your private chat (test)', live ? `https://t.me/${String(DEFAULTS.tg_channel).replace('@', '')}` : '');
    ch('Facebook', p.fb_state, p.fb_error, p.fb_verified, live ? 'posted to the Page and confirmed' : 'created as an unpublished post (test)', this.fbUrl(p));
    if (p.status === 'posted' && live) {
      const ok = p.site_state === 'done' && p.site_verified === 1;
      rows.push({ name: 'Website', ok, link: ok ? this.siteUrl(p) : '', text: ok ? 'Insights page is live' : (p.site_error || 'not updated') });
    }
    rows.push({ name: 'Drive archive', ok: p.drive_state === 'done', link: p.drive_doc_id ? `https://docs.google.com/document/d/${p.drive_doc_id}` : '', text: p.drive_state === 'done' ? 'post and card saved' : (p.drive_error || 'not saved') });
    return { rows };
  }

  async archive(p) {
    const g = this.google;
    let root = await this.store.get('drive_root');
    if (!root) { root = await g.driveFolder('TAX360 Archive', null); await this.store.set('drive_root', root); }
    const monthKey = `drive_folder:${p.mode}:${p.date.slice(0, 7)}`;
    let folder = await this.store.get(monthKey);
    if (!folder) {
      const parent = p.mode === 'test' ? await g.driveFolder('_test runs', root) : root;
      folder = await g.driveFolder(p.date.slice(0, 7), parent);
      await this.store.set(monthKey, folder);
    }
    let cardId = null;
    if (p.has_card) {
      const bytes = await this.store.card(p.date);
      if (bytes) {
        const up = await g.driveUpload({ name: `tax360-${p.date}.png`, parent: folder, mime: 'image/png', data: bytes });
        cardId = up.id;
        if (p.mode === 'live' && p.status === 'posted') await g.driveShareAnyone(cardId);   // the website shows the card from Drive
      }
    }
    const row = (k, v) => `<tr><td><b>${esc(k)}</b></td><td>${v}</td></tr>`;
    const html = `<html><body><h1>${esc(p.title)}</h1><table border="1" cellpadding="6" style="border-collapse:collapse">
${row('Date', esc(niceDate(p.date)))}${row('Type', esc(p.type))}${row('Result', esc(p.status.toUpperCase()) + (p.mode === 'test' ? ' (test run)' : ''))}
${row('Drafted', esc(p.created_at))}${row('Decision', esc(p.decided_at || '-'))}${row('Posted', esc(p.published_at || '-'))}
${row('Telegram', esc(p.tg_state || 'not sent'))}${row('Facebook', esc(p.fb_state || 'not sent') + (this.fbUrl(p) ? ` - <a href="${this.fbUrl(p)}">${this.fbUrl(p)}</a>` : ''))}
${p.status === 'posted' && p.mode === 'live' ? row('Website', `<a href="${this.siteUrl(p)}">${this.siteUrl(p)}</a>`) : ''}${p.source ? row('Source', esc(p.source)) : ''}</table>
<h2>English (Facebook + website)</h2><p>${esc(p.en).replace(/\n/g, '<br>')}</p><h2>Russian (Telegram)</h2><p>${renderTgHtml(p.ru)}</p></body></html>`;
    const doc = await g.driveUpload({ name: `TAX360 ${p.date} - ${p.title} [${p.status}]`, parent: folder, mime: 'text/html', data: html, asGoogleDoc: true });
    return { doc: doc.id, card: cardId };
  }

  // true when the site's own index lists the post (and its card, when there is one).
  async siteShows(p) {
    try {
      const req = new Request(`https://shdadvisory.com/insights/registry.json?t=${Date.now()}`);
      const r = this.env.SITE ? await this.env.SITE.fetch(req) : await this.f(req.url, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) return null;
      const hit = (await r.json()).find((e) => e && e.date === p.date);
      return !!hit && (!p.drive_card_id || !!hit.img);
    } catch { return null; }
  }

  // ---- daily and weekly self-checks ---------------------------------------------------------
  async health() {
    const problems = [];
    const token = await this.store.get('tg_token');
    if (!token) problems.push('Telegram is not connected');
    else {
      const tg = new Telegram(token, this.f);
      const me = await tg.getMe();
      if (!me.ok) problems.push('Telegram bot token is not working: ' + me.error);
      else {
        const chat = await tg.getChat(await this.cfg('tg_channel'));
        if (!chat.ok) problems.push('Telegram bot cannot see the channel: ' + chat.error);
      }
      if (!(await this.store.get('tg_owner_chat'))) problems.push('Telegram private chat for alerts is not set');
    }
    const fbToken = await this.store.get('fb_page_token');
    if (!fbToken) problems.push('Facebook is not connected');
    else {
      const r = await new Facebook({ pageId: await this.cfg('fb_page_id'), token: fbToken, version: await this.store.get('fb_api_version'), fetcher: this.f }).check();
      if (!r.ok) problems.push('Facebook Page access is not working: ' + r.error);
    }
    if (!(await this.google.configured())) problems.push('Google is not connected');
    else {
      try {
        await this.google.access(true);
        await this.google.api('GET', `https://sheets.googleapis.com/v4/spreadsheets/${await this.cfg('sheet_id')}?fields=spreadsheetId`);
      } catch (e) { problems.push('Google connection is not working: ' + e.message); }
    }
    const result = { at: iso(this.clock()), ok: problems.length === 0, problems };
    await this.store.set('health', JSON.stringify(result));
    return result;
  }

  async housekeeping(t, live) {
    const stamp = iso(this.clock());
    if (t.hm >= T.HEALTH && t.hm < T.HEALTH + 120 && (await this.store.mark('health:' + t.date, stamp))) {
      const h = await this.health();
      await this.log(null, 'health', h.ok ? 'all connections working' : h.problems.join(' | '));
      if (!h.ok && live) await this.alert('health:' + t.date, 'A connection is not working', [...h.problems, 'Fix this before 12:00 PM ET or today\'s post may not go out. Open the control room to reconnect.'], { href: `${this.base}/tax360/setup`, label: 'Open the control room' });
    }
    if (live && new Date(t.date + 'T12:00:00Z').getUTCDay() === 5 && t.hm >= T.SCORE && t.hm < T.SCORE + 180 && (await this.store.mark('score:' + t.date, stamp))) {
      const monday = addDays(t.date, -4);
      const rows = await this.store.postsBetween(monday, t.date);
      const week = [];
      for (let i = 0; i < 5; i++) {
        const d = addDays(monday, i), post = rows.find((r) => r.date === d && r.mode === 'live') || null;
        if (expectedType(d) !== 'none' || post) week.push({ date: d, expected: expectedType(d), post });
      }
      try { await this.email(pages.scorecardEmail(week, JSON.parse((await this.store.get('health')) || 'null'))); await this.log(null, 'scorecard-sent', null); } catch (e) {
        await this.store.unmark('score:' + t.date); await this.log(null, 'scorecard-failed', e.message);
      }
    }
    if (t.hm >= HM(3) && t.hm < HM(4) && (await this.store.mark('clean:' + t.date, stamp))) {
      const db = this.store.db;
      await db.batch([
        db.prepare('DELETE FROM events WHERE at < ?').bind(addDays(t.date, -180)),
        db.prepare("DELETE FROM marks WHERE at < ? AND key NOT LIKE 'alert:%'").bind(addDays(t.date, -30)),
        db.prepare('DELETE FROM marks WHERE at < ?').bind(addDays(t.date, -120)),
        db.prepare("DELETE FROM cards WHERE date < ? AND date IN (SELECT date FROM posts WHERE closed_at IS NOT NULL AND drive_state = 'done')").bind(addDays(t.date, -45)),
      ]);
    }
  }
}
