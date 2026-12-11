import test from 'node:test';
import assert from 'node:assert/strict';
import { world, draft, png } from './harness.js';
import { et } from '../src/util.js';

const today = et(new Date()).date;
const form = (o) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });

test('drafting API: key required, draft accepted as a file upload, review page approves and posts', async () => {
  const w = await world({ mode: 'test' });
  assert.equal((await w.http('/tax360/api/today')).status, 401);
  assert.equal((await w.http('/tax360/api/today', { headers: { 'x-tax360-key': 'wrong-key' } })).status, 401);
  const info = await (await w.http('/tax360/api/today', { headers: { 'x-tax360-key': 'draft-key' } })).json();
  assert.equal(info.date, today); assert.equal(info.mode, 'test'); assert.equal(info.draft, null);
  assert.ok(Array.isArray(info.recent_titles));

  const fd = new FormData();
  fd.set('meta', JSON.stringify(draft({ date: today })));
  fd.set('card', new Blob([png()], { type: 'image/png' }), 'card.png');
  const bad = new FormData(); bad.set('meta', JSON.stringify(draft({ date: today, en: 'CPA' })));
  const rej = await w.http('/tax360/api/draft', { method: 'POST', headers: { 'x-tax360-key': 'draft-key' }, body: bad });
  assert.equal(rej.status, 422);
  assert.ok((await rej.json()).problems.length >= 2);
  const ok = await w.http('/tax360/api/draft', { method: 'POST', headers: { 'x-tax360-key': 'draft-key' }, body: fd });
  assert.equal(ok.status, 201);
  assert.equal((await w.http('/tax360/api/draft', { method: 'POST', headers: { 'x-tax360-key': 'draft-key', 'content-type': 'application/json' }, body: JSON.stringify(draft({ date: today, card_b64: Buffer.from(png()).toString('base64') })) })).status, 201, 'test drafts may be replaced');

  const token = w.mail.at(-1).body.match(/\/tax360\/r\/([0-9a-f]{40})/)[1];
  const page = await w.http(`/tax360/r/${token}?a=approve`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Approve &amp; post/); assert.match(html, /TEST MODE/);
  assert.deepEqual([w.tg.length, w.fb.length], [0, 0], 'opening the link (or a mail scanner fetching it) approves nothing');
  const img = await w.http(`/tax360/card/${token}.png`);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal((await img.arrayBuffer()).byteLength, 20000);
  assert.equal((await w.http('/tax360/r/' + 'f'.repeat(40))).status, 404);

  const badEdit = await w.http(`/tax360/r/${token}`, form({ action: 'approve', title: 'Edited title for the bonus timing post', en: 'x', ru: draft().ru }));
  assert.match(await badEdit.text(), /Not saved/);
  assert.equal((await w.post(today)).status, 'pending', 'a bad edit does not approve');

  const done = await w.http(`/tax360/r/${token}`, form({ action: 'approve', title: 'Edited title for the bonus timing post', en: draft().en, ru: draft().ru }));
  assert.equal(done.status, 303);
  const p = await w.post(today);
  assert.equal(p.title, 'Edited title for the bonus timing post');
  assert.deepEqual([w.tg.length, w.fb.length], [1, 1], 'approval posted straight away (test mode)');
  await w.http(`/tax360/r/${token}`, form({ action: 'approve' }));
  assert.deepEqual([w.tg.length, w.fb.length], [1, 1], 'pressing Approve twice does not post twice');
  assert.match(await (await w.http(`/tax360/r/${token}`)).text(), /Posted|Posting/);
});

test('control room: one-time link, passphrase, session, forms', async () => {
  const w = await world({ mode: 'test', connected: false });
  assert.equal((await w.http('/tax360/setup')).status, 403);
  assert.equal((await w.http('/tax360/setup?k=nope')).status, 403);
  assert.match(await (await w.http('/tax360/setup?k=admin-key')).text(), /Create your passphrase/);
  assert.match(await (await w.http('/tax360/setup/claim', form({ k: 'admin-key', pass: 'short', pass2: 'short' }))).text(), /at least 12/);
  const claimed = await w.http('/tax360/setup/claim', form({ k: 'admin-key', pass: 'correct horse battery', pass2: 'correct horse battery' }));
  assert.equal(claimed.status, 303);
  const cookie = claimed.headers.get('set-cookie').split(';')[0];
  assert.equal((await w.http('/tax360/setup/claim', form({ k: 'admin-key', pass: 'another passphrase 1', pass2: 'another passphrase 1' }))).status, 403, 'the setup link works once');
  assert.match(await (await w.http('/tax360/setup?k=admin-key')).text(), /Passphrase/, 'without the cookie: login form');
  assert.equal((await w.http('/tax360/setup/login', form({ pass: 'wrong wrong wrong' }))).status, 401);
  assert.equal((await w.http('/tax360/setup/login', form({ pass: 'correct horse battery' }))).status, 303);

  const room = await (await w.http('/tax360/setup', { headers: { cookie } })).text();
  assert.match(room, /TEST MODE/); assert.match(room, /draft-key/); assert.match(room, /tax360\/oauth\/google/);
  const csrf = room.match(/name="csrf" value="([0-9a-f]{64})"/)[1];
  const post = (o, c = csrf) => w.http('/tax360/setup/do', { ...form({ csrf: c, ...o }), headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' } });
  assert.match((await post({ do: 'mode', mode: 'live' })).headers.get('location'), /e=Cannot%20go%20live/);
  assert.match((await post({ do: 'pause', paused: '1' }, 'bad')).headers.get('location'), /e=That%20form%20expired/);
  assert.match((await post({ do: 'telegram', token: '123:abc', channel: 'tax360advisory' })).headers.get('location'), /m=Telegram%20saved/);
  assert.equal(await w.engine().store.get('tg_token'), '123:abc');
  const stored = await w.env.DB.prepare("SELECT value FROM config WHERE key = 'tg_token'").first();
  assert.ok(!stored.value.includes('123:abc'), 'secrets are encrypted in the database');
  assert.equal((await w.http('/tax360/setup/do', form({ csrf, do: 'pause', paused: '1' }))).headers.get('location'), '/tax360/setup', 'no cookie, no action');
  assert.equal(await w.engine().store.get('paused'), null);
});
