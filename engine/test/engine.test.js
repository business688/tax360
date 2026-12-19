import test from 'node:test';
import assert from 'node:assert/strict';
import { world, draft, png, et } from './harness.js';
import { expectedType, titleSimilarity, telegramHtmlProblems, slugify, et as etOf } from '../src/util.js';
import { checkDraft } from '../src/engine.js';

const D = '2026-12-14';   // a Monday that is not the first Monday: tax tip day
const approve = async (w, date = D) => { const p = await w.post(date); return w.engine().decide(p.token, 'approve', null); };
const sends = (w) => ({ tg: w.tg.length, fb: w.fb.length });

test('calendar: tip Mon/Wed/Fri, economic on the first Monday', () => {
  assert.equal(expectedType('2026-12-07'), 'economic');
  assert.equal(expectedType('2026-12-14'), 'tip');
  assert.equal(expectedType('2026-12-09'), 'tip');
  assert.equal(expectedType('2026-12-11'), 'tip');
  assert.equal(expectedType('2026-12-15'), 'none');
  assert.equal(expectedType('2026-12-12'), 'none');
  assert.deepEqual(etOf(new Date('2026-07-01T16:00:00Z')), { date: '2026-07-01', hm: 720 });   // summer: EDT
  assert.deepEqual(etOf(new Date('2026-12-14T17:00:00Z')), { date: '2026-12-14', hm: 720 });   // winter: EST
});

test('happy path: draft -> email -> approve -> posts at noon exactly once -> website, Drive, one result email', async () => {
  const w = await world();
  const r = await w.engine().intake(draft(), png());
  assert.equal(r.status, 201);
  assert.equal(w.mail.length, 1);
  assert.match(w.mail[0].subject, /TAX360 to approve - Mon, Dec 14, 2026/);
  assert.match(w.mail[0].body, /\/tax360\/r\/[0-9a-f]{40}\?a=approve/);

  w.at(D, '09:00'); await w.tick(3);
  assert.equal(w.mail.length, 1, 'no extra emails while waiting');
  await approve(w);
  w.at(D, '11:30'); await w.tick(29);
  assert.equal(w.mail.length, 1, 'approved posts get no reminder');
  assert.deepEqual(sends(w), { tg: 0, fb: 0 }, 'nothing before noon');

  w.at(D, '12:00'); await w.tick(1);
  assert.deepEqual(sends(w), { tg: 1, fb: 1 });
  assert.equal(w.tg[0].method, 'sendPhoto');
  assert.equal(w.tg[0].chat_id, '@tax360advisory');
  assert.equal(w.fb[0].published, 'true');
  assert.match(w.fb[0].path, /376797925519704\/photos$/);

  await w.tick(8);
  const p = await w.post();
  assert.equal(p.status, 'posted');
  assert.equal(p.tg_verified, 1); assert.equal(p.fb_verified, 1);
  assert.equal(p.drive_state, 'done'); assert.equal(p.site_state, 'done'); assert.equal(p.site_verified, 1);
  assert.ok(p.closed_at);
  assert.deepEqual(sends(w), { tg: 1, fb: 1 }, 'still exactly one post per channel');
  assert.equal(w.sheet.length, 1);
  const [feedRow, postsRow] = w.sheet[0].requests.map((x) => x.updateCells);
  assert.equal(feedRow.start.sheetId, 1631700613); assert.equal(feedRow.start.rowIndex, 3);
  assert.equal(feedRow.rows[0].values[0].userEnteredValue.numberValue, 46370);          // 2026-12-14 as a sheet date
  assert.equal(feedRow.rows[0].values[1].userEnteredValue.stringValue, '376797925519704_900');
  assert.equal(postsRow.start.sheetId, 360360);
  assert.equal(postsRow.rows[0].values[1].userEnteredValue.stringValue, w.drive.find((f) => f.name === 'tax360-2026-12-14.png').id);
  assert.ok(w.drive.find((f) => f.name === 'tax360-2026-12-14.png').shared, 'card is link-shared for the website');
  assert.ok(w.drive.find((f) => f.name.startsWith('TAX360 2026-12-14 - Year-end bonus') && f.name.endsWith('[posted]')));
  assert.equal(w.mail.length, 2);
  assert.match(w.mail[1].subject, /TAX360 posted - Mon, Dec 14, 2026/);
  assert.match(w.mail[1].body, /insights\/2026-12-14-year-end-bonus-timing-decides-the-deduction-year\//);

  const before = w.calls.length;
  w.at(D, '15:00'); await w.tick(5);
  assert.deepEqual(sends(w), { tg: 1, fb: 1 });
  assert.equal(w.mail.length, 2);
  assert.equal(w.calls.length, before, 'a closed post causes no further outside calls');
});

test('a second draft for the same day is refused', async () => {
  const w = await world();
  assert.equal((await w.engine().intake(draft(), png())).status, 201);
  const again = await w.engine().intake(draft({ title: 'A completely different retirement plan topic' }), png());
  assert.equal(again.status, 409);
  assert.equal(w.mail.length, 1, 'no duplicate review email');
  assert.equal((await w.post()).title, 'Year-end bonus timing decides the deduction year', 'card and text were not overwritten');
});

test('no approval: one reminder at 11:30, never posts, expires at 8 PM, draft is archived', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  w.at(D, '11:29'); await w.tick(1);
  assert.equal(w.mail.length, 1);
  await w.tick(40);                         // 11:30 -> 12:10
  assert.equal(w.mail.length, 2);
  assert.match(w.mail[1].subject, /^Reminder: TAX360 to approve/);
  w.at(D, '19:58'); await w.tick(6);
  const p = await w.post();
  assert.equal(p.status, 'expired');
  assert.deepEqual(sends(w), { tg: 0, fb: 0 });
  assert.equal(w.mail.length, 2, 'nothing after the single reminder');
  assert.ok(w.drive.find((f) => f.name.endsWith('[expired]')), 'unposted draft is still kept in Drive');
  assert.equal(w.sheet.length, 0, 'website untouched');
  const late = await w.engine().decide(p.token, 'approve', null);
  assert.equal(late.post.status, 'expired');
});

test('late approval (2:30 PM) posts right away', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  w.at(D, '14:30'); await approve(w); await w.tick(1);
  assert.deepEqual(sends(w), { tg: 1, fb: 1 });
});

test('approval at 8:01 PM is refused', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  w.at(D, '20:01');
  const r = await approve(w);
  assert.match(r.error, /Too late/);
  await w.tick(2);
  assert.deepEqual(sends(w), { tg: 0, fb: 0 });
});

test('skip, and cancel after approving', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  await approve(w);
  const p = await w.post();
  assert.equal((await w.engine().decide(p.token, 'skip', null)).post.status, 'skipped');
  w.at(D, '12:00'); await w.tick(5);
  assert.deepEqual(sends(w), { tg: 0, fb: 0 });
  assert.equal(w.mail.length, 1);
});

test('missing draft raises exactly one alert at 9:45', async () => {
  const w = await world();
  w.at(D, '09:44'); await w.tick(1);
  assert.equal(w.mail.length, 0);
  await w.tick(30);
  assert.equal(w.mail.length, 1);
  assert.match(w.mail[0].subject, /needs attention - No draft arrived for Mon, Dec 14/);
  w.at('2026-12-15', '10:00'); await w.tick(3);
  assert.equal(w.mail.length, 1, 'Tuesday is not a posting day');
});

test('approve click and the timer firing together still post once', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  w.at(D, '12:05'); await approve(w);
  await Promise.all([w.engine().advance(D), w.engine().advance(D), w.engine().advance(D), w.engine().tick()]);
  assert.deepEqual(sends(w), { tg: 1, fb: 1 });
});

test('Telegram: no clear answer, but the post is on the channel -> never re-sent', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  await approve(w);
  let first = true;
  w.on.telegram = (m, body) => {
    if (m !== 'sendPhoto' || !first) return;
    first = false;
    w.channelPage += `<div class="tgme_widget_message">${body.caption}</div>`;      // it did go out...
    throw new Error('connection reset');                                            // ...but we never heard back
  };
  w.at(D, '12:00'); await w.tick(6);
  const p = await w.post();
  assert.equal(p.tg_state, 'done'); assert.equal(p.tg_verified, 1);
  assert.equal(w.tg.length, 0, 'no second send');
  assert.equal(p.status, 'posted');
});

test('Telegram: no clear answer and NOT on the channel -> re-sent once', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  await approve(w);
  let first = true;
  w.on.telegram = (m) => { if (m === 'sendPhoto' && first) { first = false; return new Response('bad gateway', { status: 502 }); } };
  w.at(D, '12:00'); await w.tick(8);
  assert.equal(w.tg.length, 1);
  assert.equal((await w.post()).tg_state, 'done');
});

test('Telegram: unclear and channel unreadable -> stops and alerts instead of guessing', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  await approve(w);
  w.on.telegram = (m) => { if (m === 'sendPhoto') throw new Error('timeout'); };
  w.on.channel = () => new Response('nope', { status: 500 });
  w.at(D, '12:00'); await w.tick(20);
  const p = await w.post();
  assert.equal(p.tg_state, 'failed');
  assert.equal(p.fb_state, 'done');
  assert.equal(p.status, 'posted');
  assert.equal(p.tg_attempts, 1, 'tried once only');
  assert.ok(w.mail.some((m) => /needs attention - One channel failed/.test(m.subject)));
});

test('Facebook: temporary refusal is retried; expired token fails fast with an alert', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  await approve(w);
  let n = 0;
  w.on.facebook = () => (++n <= 2 ? new Response(JSON.stringify({ error: { code: 368, message: 'Temporarily blocked' } }), { status: 400 }) : undefined);
  w.at(D, '12:00'); await w.tick(6);
  assert.equal(w.fb.length, 1);
  assert.equal((await w.post()).fb_attempts, 3);

  const v = await world();
  await v.engine().intake(draft(), png());
  await approve(v);
  v.on.facebook = () => new Response(JSON.stringify({ error: { code: 190, message: 'Session has expired' } }), { status: 400 });
  v.at(D, '12:00'); await v.tick(4);
  const p = await v.post();
  assert.equal(p.fb_state, 'failed'); assert.equal(p.fb_attempts, 1);
  assert.equal(p.tg_state, 'done'); assert.equal(p.status, 'posted');
  assert.ok(v.mail.some((m) => /One channel failed/.test(m.subject) && /Session has expired/.test(m.body)));
  await v.tick(6);
  assert.equal(v.sheet.length, 1, 'website still updated when one channel worked');
});

test('Facebook unclear reply: found on the Page -> not re-posted', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  await approve(w);
  let first = true;
  w.on.facebook = (path, body) => {
    if (!first) return; first = false;
    w.fbFeed.unshift({ id: '376797925519704_777', message: body.caption });
    return new Response('upstream error', { status: 503 });
  };
  w.at(D, '12:00'); await w.tick(6);
  const p = await w.post();
  assert.equal(w.fb.length, 0); assert.equal(p.fb_state, 'done'); assert.equal(p.fb_id, '376797925519704_777');
});

test('both channels refuse -> failed, alert, nothing on the website', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  await approve(w);
  w.on.telegram = (m) => (m === 'sendPhoto' ? new Response(JSON.stringify({ ok: false, error_code: 403, description: 'bot was kicked' }), { status: 403 }) : undefined);
  w.on.facebook = () => new Response(JSON.stringify({ error: { code: 200, message: 'Permissions error' } }), { status: 403 });
  w.at(D, '12:00'); await w.tick(5);
  const p = await w.post();
  assert.equal(p.status, 'failed');
  assert.equal(w.sheet.length, 0);
  assert.ok(w.mail.some((m) => /Both channels failed/.test(m.subject)));
  assert.ok(p.closed_at);
});

test('email outage: review email retried, then the approval link goes to Telegram', async () => {
  const w = await world();
  w.on.gmail = () => new Response(JSON.stringify({ error: { message: 'backend error' } }), { status: 503 });
  const r = await w.engine().intake(draft(), png());
  assert.equal(r.body.review_email_sent, false);
  await w.tick(3);
  assert.equal(w.tg.length, 1);
  assert.equal(w.tg[0].chat_id, '555');
  assert.match(w.tg[0].text, /tax360\/r\/[0-9a-f]{40}/);
  w.on.gmail = null;
  await w.tick(1);
  assert.equal(w.mail.length, 1);
  await w.tick(5);
  assert.equal(w.mail.length, 1, 'sent once after recovery');
});

test('Drive hiccup is retried; website failure is reported in the result email', async () => {
  const w = await world();
  await w.engine().intake(draft(), png());
  await approve(w);
  let d = 0;
  w.on.drive = () => (++d <= 2 ? new Response('{"error":{"message":"rate limit"}}', { status: 429 }) : undefined);
  w.on.sheet = () => new Response('{"error":{"message":"The caller does not have permission"}}', { status: 403 });
  w.at(D, '12:00'); await w.tick(15);
  const p = await w.post();
  assert.equal(p.drive_state, 'done'); assert.equal(p.site_state, 'failed');
  assert.equal(w.drive.filter((f) => f.name === 'tax360-2026-12-14.png').length, 1, 'no duplicate files after retries');
  const final = w.mail.at(-1);
  assert.match(final.subject, /posted, with a problem/);
  assert.match(final.body, /does not have permission/);
  assert.ok(p.closed_at);
});

test('long Russian text goes as photo + message; a failed text is retried without a second photo', async () => {
  const w = await world();
  const longRu = draft().ru + '\n\n' + 'Дополнительное пояснение для владельцев бизнеса о сроках и документах. '.repeat(14);
  await w.engine().intake(draft({ type: 'special', ru: longRu }), png());
  await approve(w);
  let first = true;
  w.on.telegram = (m) => { if (m === 'sendMessage' && first) { first = false; return new Response(JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 5 } }), { status: 429 }); } };
  w.at(D, '12:00'); await w.tick(5);
  assert.deepEqual(w.tg.map((x) => x.method), ['sendPhoto', 'sendMessage']);
  assert.equal(w.tg[0].caption, undefined);
  assert.equal((await w.post()).tg_state, 'done');
});

test('test mode: private chat + unpublished Facebook post, website untouched, posts immediately', async () => {
  const w = await world({ mode: 'test' });
  w.at('2026-12-15', '09:00');                                   // a Tuesday: allowed in test mode
  const r = await w.engine().intake(draft({ date: '2026-12-15' }), png());
  assert.equal(r.status, 201);
  assert.match(w.mail[0].subject, /^\[TEST\] /);
  await approve(w, '2026-12-15'); await w.tick(4);
  assert.equal(w.tg[0].chat_id, '555');
  assert.equal(w.fb[0].published, 'false');
  assert.equal(w.sheet.length, 0);
  assert.ok(w.drive.find((f) => f.name === '_test runs'));
  assert.ok(!w.drive.find((f) => f.name === 'tax360-2026-12-15.png').shared);
  const p = await w.post('2026-12-15');
  assert.equal(p.status, 'posted'); assert.ok(p.closed_at);
  // going live: a real draft for the same date replaces the test one
  await w.engine().store.set('mode', 'live');
  w.at('2026-12-16', '08:30');
  await w.engine().intake(draft({ date: '2026-12-16' }), png());
  assert.equal((await w.post('2026-12-16')).mode, 'live');
  assert.equal((await w.engine().today()).draft.mode, 'live');
});

test('a finished test post does not hold the day once the program is live', async () => {
  const w = await world({ mode: 'test' });
  w.at(D, '09:00');
  await w.engine().intake(draft({ date: D, title: 'Holiday gifts for clients and the 25 dollar limit' }), png());
  await approve(w, D); await w.tick(4);
  assert.equal((await w.engine().today()).draft.mode, 'test');       // still test mode: the day is taken
  await w.engine().store.set('mode', 'live');
  assert.equal((await w.engine().today()).draft, null);              // live: the drafting task sees a free day
  w.at(D, '09:50'); await w.tick(1);
  assert.equal(w.mail.filter((m) => /No draft arrived/.test(m.subject)).length, 1);
  const r = await w.engine().intake(draft({ date: D }), png());
  assert.equal(r.status, 201);
  assert.equal((await w.post(D)).mode, 'live');
  assert.equal((await w.engine().today()).draft.status, 'pending');
});

test('a reworded draft on an already-posted subject is rejected', async () => {
  const ctx = { today: D, hm: 510, mode: 'live', recent: [
    { date: '2026-07-20', title: 'The 1099-NEC threshold rose from $600 to $2,000' },
    { date: '2026-12-02', title: 'Customers pay you through PayPal or Venmo? The 1099-K line is back at $20,000' },
  ] };
  const probs = (title) => checkDraft(draft({ title }), png(), ctx).problems.join(' | ');
  assert.match(probs('Paid a contractor in 2026? The 1099 line is now $2,000, not $600'), /same subject \(1099-nec\)/);
  assert.match(probs('Paying contractors? The 1099-NEC line rose from $600 to $2,000'), /topic repeats/);
  assert.match(probs('Sold on Etsy or eBay? Form 1099-K is coming in January'), /same subject \(1099-k\)/);
  assert.equal(probs('Home office deduction for S corporation owners'), '');
});

test('an expired or skipped live draft still counts as history', async () => {
  const w = await world();
  await w.engine().store.set('mode', 'live');
  await w.engine().intake(draft({ date: D, title: 'Paying contractors? The 1099-NEC line rose from $600 to $2,000' }), png());
  await w.engine().store.db.prepare("UPDATE posts SET status = 'expired' WHERE date = ?").bind(D).run();
  const titles = (await w.engine().store.recentTitles('2026-01-01')).map((r) => r.title);
  assert.ok(titles.includes('Paying contractors? The 1099-NEC line rose from $600 to $2,000'));
});

test('draft checks reject what used to slip through', async () => {
  const ctx = { today: D, hm: 510, mode: 'live', recent: [{ date: '2026-12-09', title: 'Year-end bonus for your team: timing decides which year' }] };
  const bad = (over, card = png()) => checkDraft(draft(over), card, ctx).problems.join(' | ');
  assert.equal(checkDraft(draft({ title: 'Home office deduction for S corporation owners' }), png(), ctx).problems.length, 0);
  assert.match(bad({}), /topic repeats/);
  const t = { title: 'Home office deduction for S corporation owners' };
  assert.match(bad({ ...t, en: draft().en.replace('tax advisor', 'CPA') }), /"CPA" is not allowed/);
  assert.match(bad(t, png(1200, 1200)), /must be exactly 1080x1350/);
  assert.match(bad(t, new Uint8Array(20000)), /not a PNG/);
  assert.match(bad(t, null), /card is missing/);
  assert.equal(checkDraft(draft({ ...t, no_card: true }), null, ctx).problems.length, 0);
  assert.match(bad({ ...t, date: '2026-12-15' }), /not a posting day/);
  assert.match(bad({ ...t, type: 'economic' }), /tax tip day/);
  assert.match(bad({ ...t, date: '2026-12-11' }), /in the past/);
  assert.match(bad({ ...t, ru: draft().ru.replace('</b>', '') }), /unclosed tag/);
  assert.match(bad({ ...t, ru: 'Short English text' }), /does not look like Russian/);
  assert.match(bad({ ...t, en: draft().en + ' <b>x</b>' }), /no HTML/);
  assert.match(bad({ ...t, en: 'Too short. #a #b' }), /en has \d+ words/);
  assert.match(checkDraft(draft(t), png(), { ...ctx, hm: 1210 }).problems.join(), /too late/);
  assert.ok(titleSimilarity('Home office deduction for S corp owners', 'Bonus depreciation after the new law') < 0.3);
  assert.deepEqual(telegramHtmlProblems('<b>ok</b> R&amp;D <a href="https://x.y">l</a>'), []);
  assert.equal(slugify("Year-end bonus for your team: timing decides which year gets the deduction"), 'year-end-bonus-for-your-team-timing-decides-which-year-gets');
});

test('Friday scorecard and the 7 AM connection check', async () => {
  const w = await world();
  w.at(D, '07:00'); await w.tick(1);
  assert.equal(w.mail.length, 0, 'healthy: no email');
  w.on.googleToken = () => new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Token has been revoked' }), { status: 400 });
  w.on.gmail = () => new Response('{"error":{"message":"Invalid Credentials"}}', { status: 401 });
  w.at('2026-12-16', '07:00'); await w.tick(1);
  assert.equal(w.mail.length, 0);
  assert.equal(w.tg.length, 1, 'email is down, so the alert arrives on Telegram');
  assert.match(w.tg[0].text, /Google connection is not working/);
  w.on.googleToken = null; w.on.gmail = null;
  await w.engine().intake(draft({ date: '2026-12-16', title: 'Home office deduction for S corporation owners' }), png());
  await approve(w, '2026-12-16');
  w.at('2026-12-16', '12:00'); await w.tick(8);
  w.at('2026-12-18', '17:00'); await w.tick(2);
  const card = w.mail.filter((m) => /week scorecard/.test(m.subject));
  assert.equal(card.length, 1);
  assert.match(card[0].subject, /1 of 3 posted/);
});
