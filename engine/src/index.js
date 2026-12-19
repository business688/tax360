// HTTP entry points and the every-minute timer.
import { Engine, T } from './engine.js';
import * as pages from './pages.js';
import { et, safeEqual, hmacHex, b64decode, safeFetch } from './util.js';
import { authUrl, exchangeCode } from './google.js';
import { Telegram } from './telegram.js';
import { pageTokenFromUserToken } from './facebook.js';

const json = (body, status = 200) => new Response(JSON.stringify(body, null, 1), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const html = (body, status = 200, extra) => new Response(body, { status, headers: pages.htmlHeaders(extra) });
const seeOther = (location, extra = {}) => new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store', ...extra } });

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(new Engine(env).tick()); },
  async fetch(request, env, ctx) {
    try { return await route(request, env, ctx); } catch (e) {
      console.log('tax360 error:', e && e.stack ? e.stack : String(e));
      return json({ ok: false, error: 'internal', message: String(e && e.message ? e.message : e) }, 500);
    }
  },
};

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;
  if (!path.startsWith('/tax360')) return new Response('Not found', { status: 404 });
  const engine = new Engine(env, { ...(env.BASE_URL ? {} : { }) });
  if (!env.BASE_URL) engine.base = url.origin;

  if (path === '/tax360/healthz') {
    const last = await engine.store.get('last_tick');
    return json({ ok: true, last_tick: last, fresh: !!last && Date.now() - new Date(last) < 300000 });
  }

  // ---- drafting task API ---------------------------------------------------------
  if (path.startsWith('/tax360/api/')) {
    if (!env.DRAFT_KEY || !safeEqual(request.headers.get('x-tax360-key'), env.DRAFT_KEY)) return json({ ok: false, error: 'unauthorized', message: 'Missing or wrong x-tax360-key.' }, 401);
    if (path === '/tax360/api/today' && method === 'GET') return json({ ok: true, ...(await engine.today()) });
    if (path === '/tax360/api/draft' && method === 'POST') {
      if (Number(request.headers.get('content-length') || 0) > 4000000) return json({ ok: false, error: 'too_large' }, 413);
      let meta, card = null;
      try {
        if ((request.headers.get('content-type') || '').includes('multipart/form-data')) {
          const fd = await request.formData();
          meta = JSON.parse(String(fd.get('meta') || '{}'));
          const file = fd.get('card');
          if (file && typeof file !== 'string') card = new Uint8Array(await file.arrayBuffer());
        } else {
          meta = await request.json();
          if (meta.card_b64) card = b64decode(meta.card_b64);
          delete meta.card_b64;
        }
      } catch (e) { return json({ ok: false, error: 'bad_request', message: 'Could not read the draft: ' + e.message }, 400); }
      const r = await engine.intake(meta, card);
      return json(r.body, r.status);
    }
    return json({ ok: false, error: 'not_found' }, 404);
  }

  // ---- card image for the review email and page -------------------------------------
  let m = path.match(/^\/tax360\/card\/([0-9a-f]{40})\.png$/);
  if (m && (method === 'GET' || method === 'HEAD')) {
    const p = await engine.store.postByToken(m[1]);
    const bytes = p && p.has_card ? await engine.store.card(p.date) : null;
    if (!bytes) return new Response('Not found', { status: 404 });
    return new Response(method === 'HEAD' ? null : bytes, { headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=3600', 'x-robots-tag': 'noindex' } });
  }

  // ---- review page: where the owner approves ---------------------------------------
  m = path.match(/^\/tax360\/r\/([0-9a-f]{40})$/);
  if (m) {
    const token = m[1];
    const view = (p, extra = {}) => html(pages.reviewPage(p, {
      cardUrl: `/tax360/card/${p.token}.png`, t: et(engine.clock()), focus: url.searchParams.get('a'),
      links: { fb: engine.fbUrl(p), site: engine.siteUrl(p), drive: p.drive_doc_id ? `https://docs.google.com/document/d/${p.drive_doc_id}` : '' }, ...extra,
    }));
    if (method === 'GET') {
      const p = await engine.store.postByToken(token);
      return p ? view(p) : pages.messagePage('Link not found', 'This review link is no longer valid. A newer draft may have replaced it.', 404);
    }
    if (method === 'POST') {
      const form = await request.formData();
      const action = String(form.get('action') || '');
      const edits = form.has('ru') ? { title: String(form.get('title') || ''), ru: String(form.get('ru') || ''), en: String(form.get('en') || '') } : null;
      const r = await engine.decide(token, action, edits);
      if (!r.post) return pages.messagePage('Link not found', 'This review link is no longer valid.', 404);
      if (r.error || r.flash) return view(r.post, { error: r.error, flash: r.flash });
      if (r.post.status === 'approved') ctx.waitUntil(engine.advance(r.post.date).catch((e) => engine.log(r.post.date, 'error', 'advance after approve: ' + e.message)));
      return seeOther(`/tax360/r/${token}`);
    }
    return new Response('Method not allowed', { status: 405 });
  }

  if (path === '/tax360/oauth/google' || path.startsWith('/tax360/setup')) return admin(request, env, engine, url, path);
  return new Response('Not found', { status: 404 });
}

// ---- control room -------------------------------------------------------------------

async function session(request, env) {
  const c = (request.headers.get('cookie') || '').match(/(?:^|;\s*)t360s=(\d+)\.([0-9a-f]{64})/);
  if (!c || Number(c[1]) < Date.now()) return null;
  if (!safeEqual(c[2], await hmacHex(env.MASTER_KEY, 'sess:' + c[1]))) return null;
  return { exp: c[1], csrf: await hmacHex(env.MASTER_KEY, 'csrf:' + c[1]) };
}

async function sessionCookie(env) {
  const exp = String(Date.now() + 12 * 3600 * 1000);
  return `t360s=${exp}.${await hmacHex(env.MASTER_KEY, 'sess:' + exp)}; Path=/tax360; Max-Age=43200; HttpOnly; Secure; SameSite=Lax`;
}

async function admin(request, env, engine, url, path) {
  const store = engine.store, method = request.method;
  const passHash = await store.get('admin_pass');
  const back = (msg, isError) => seeOther(`/tax360/setup?${isError ? 'e' : 'm'}=${encodeURIComponent(msg)}`);

  if (path === '/tax360/setup/claim' && method === 'POST') {
    const form = await request.formData();
    const k = String(form.get('k') || ''), pass = String(form.get('pass') || '');
    if (passHash || !safeEqual(k, env.ADMIN_KEY)) return pages.messagePage('Setup link not valid', 'A passphrase is already set, or this link is wrong.', 403);
    if (pass.length < 12 || pass !== String(form.get('pass2') || '')) return html(pages.claimPage(k, 'The passphrase must be at least 12 characters and both entries must match.'));
    await store.set('admin_pass', await hmacHex(env.MASTER_KEY, 'pass:' + pass));
    await store.event(null, 'admin', 'passphrase created');
    return seeOther('/tax360/setup', { 'set-cookie': await sessionCookie(env) });
  }

  if (path === '/tax360/setup/login' && method === 'POST') {
    const [n, since] = ((await store.get('login_fail')) || '0:0').split(':').map(Number);
    if (n >= 8 && Date.now() - since < 1800000) return html(pages.loginPage('Too many wrong attempts. Try again in 30 minutes.'), 429);
    const form = await request.formData();
    if (!passHash || !safeEqual(await hmacHex(env.MASTER_KEY, 'pass:' + String(form.get('pass') || '')), passHash)) {
      await store.set('login_fail', `${Date.now() - since < 1800000 ? n + 1 : 1}:${Date.now() - since < 1800000 ? since : Date.now()}`);
      return html(pages.loginPage('Wrong passphrase.'), 401);
    }
    await store.set('login_fail', null);
    return seeOther('/tax360/setup', { 'set-cookie': await sessionCookie(env) });
  }

  const s = await session(request, env);
  if (!s) {
    if (path !== '/tax360/setup') return seeOther('/tax360/setup');
    if (!passHash) {
      const k = url.searchParams.get('k') || '';
      return safeEqual(k, env.ADMIN_KEY) ? html(pages.claimPage(k)) : pages.messagePage('Setup link needed', 'Open the one-time setup link you were given to create your passphrase.', 403);
    }
    return html(pages.loginPage());
  }

  const redirect = `${engine.base}/tax360/oauth/google`;
  const tgCode = String(parseInt((await hmacHex(env.MASTER_KEY, 'tgcode:' + s.exp)).slice(0, 8), 16) % 1000000).padStart(6, '0');

  if (path === '/tax360/setup/google' && method === 'GET') {
    const id = await store.get('g_client_id');
    if (!id) return back('Save the Google client ID and secret first.', true);
    const ts = String(Date.now());
    return seeOther(authUrl(id, redirect, `${ts}.${await hmacHex(env.MASTER_KEY, 'oauth:' + ts)}`));
  }

  if (path === '/tax360/oauth/google' && method === 'GET') {
    const [ts, sig] = (url.searchParams.get('state') || '').split('.');
    if (!ts || Date.now() - Number(ts) > 900000 || !safeEqual(sig, await hmacHex(env.MASTER_KEY, 'oauth:' + ts))) return back('Google sign-in expired. Please try again.', true);
    if (!url.searchParams.get('code')) return back('Google sign-in was cancelled: ' + (url.searchParams.get('error') || 'no code returned'), true);
    try {
      const tok = await exchangeCode({ clientId: await store.get('g_client_id'), clientSecret: await store.get('g_client_secret'), code: url.searchParams.get('code'), redirect, fetcher: safeFetch });
      if (!tok.refresh_token) return back('Google did not return a long-term sign-in. Remove this app at myaccount.google.com/permissions and connect again.', true);
      const need = ['gmail.send', 'drive.file', 'spreadsheets'].filter((x) => !(tok.scope || '').includes(x));
      if (need.length) return back('Google sign-in is missing permissions (' + need.join(', ') + '). Connect again and tick every box.', true);
      await store.set('g_refresh', tok.refresh_token);
      await store.set('g_access', tok.access_token);
      await store.set('g_access_exp', String(Date.now() + (tok.expires_in || 3000) * 1000));
      const email = await engine.google.userEmail();
      await store.set('g_email', email);
      await store.event(null, 'admin', 'Google connected');
      return back(`Google connected as ${email}. Review emails will go to this address.`);
    } catch (e) { return back(e.message, true); }
  }

  if (path === '/tax360/setup/do' && method === 'POST') {
    const form = await request.formData();
    if (!safeEqual(String(form.get('csrf') || ''), s.csrf)) return back('That form expired. Please try again.', true);
    const v = (k) => String(form.get(k) || '').trim();
    try {
      switch (v('do')) {
        case 'telegram': {
          if (v('token')) await store.set('tg_token', v('token'));
          if (v('channel')) await store.set('tg_channel', /^-?\d+$/.test(v('channel')) ? v('channel') : '@' + v('channel').replace(/^@|^https?:\/\/t\.me\//, ''));
          const token = await store.get('tg_token');
          if (!token) return back('Paste the bot token first.', true);
          const tg = new Telegram(token, safeFetch);
          const me = await tg.getMe();
          if (!me.ok) return back('Telegram did not accept that token: ' + me.error, true);
          const chat = await tg.getChat(await engine.cfg('tg_channel'));
          if (!chat.ok) return back(`Bot @${me.result.username} is valid but cannot see the channel (${chat.error}). Add it to the channel as an admin.`, true);
          return back(`Telegram saved: bot @${me.result.username} can see "${chat.result.title}".`);
        }
        case 'tgchat': {
          const token = await store.get('tg_token');
          if (!token) return back('Save the bot token first.', true);
          const up = await new Telegram(token, safeFetch).getUpdates();
          if (!up.ok) return back('Could not read messages sent to the bot: ' + up.error, true);
          const hit = up.result.map((u) => u.message).filter((x) => x && x.chat && x.chat.type === 'private' && String(x.text || '').trim() === tgCode).pop();
          if (!hit) return back(`No message with the code ${tgCode} found. Open the bot in Telegram, press Start, send the code, then click again.`, true);
          await store.set('tg_owner_chat', String(hit.chat.id));
          return back(`Private chat set (${hit.chat.first_name || 'you'}).`);
        }
        case 'tgtest':
          return (await engine.dm('<b>TAX360 Desk</b>\nTest message: this private chat will receive test posts and emergency alerts.')) ? back('Test message sent. Check Telegram.') : back('Could not send the test message.', true);
        case 'google':
          if (v('client_id')) await store.set('g_client_id', v('client_id'));
          if (v('client_secret')) await store.set('g_client_secret', v('client_secret'));
          return back('Google client saved. Now click "Connect Google".');
        case 'facebook': {
          const appId = v('app_id') || await store.get('fb_app_id'), secret = v('app_secret') || await store.get('fb_app_secret');
          const pageId = v('page_id') || await engine.cfg('fb_page_id');
          if (!appId || !secret || !v('user_token')) return back('App ID, App secret and the user token are all needed.', true);
          const r = await pageTokenFromUserToken({ appId, appSecret: secret, userToken: v('user_token'), pageId, fetcher: safeFetch });
          await store.set('fb_app_id', appId); await store.set('fb_app_secret', secret); await store.set('fb_page_id', pageId); await store.set('fb_page_token', r.token);
          await store.event(null, 'admin', 'Facebook connected');
          return back(`Facebook connected to the Page "${r.name}".`);
        }
        case 'mode': {
          if (v('mode') === 'live') {
            const missing = [!(await store.get('tg_token')) && 'Telegram', !(await store.get('tg_owner_chat')) && 'Telegram private chat', !(await store.get('fb_page_token')) && 'Facebook', !(await store.get('g_refresh')) && 'Google'].filter(Boolean);
            if (missing.length) return back('Cannot go live yet. Still to connect: ' + missing.join(', ') + '.', true);
          }
          await store.set('mode', v('mode') === 'live' ? 'live' : 'test');
          await store.event(null, 'admin', 'mode set to ' + (v('mode') === 'live' ? 'live' : 'test'));
          return back(v('mode') === 'live' ? 'LIVE. Approved posts now go to the public channel and Page.' : 'Test mode. Nothing posts publicly.');
        }
        case 'pause':
          await store.set('paused', v('paused') ? '1' : null);
          return back(v('paused') ? 'Paused: no missing-draft alerts until you resume.' : 'Resumed.');
        case 'check': {
          const h = await engine.health();
          return back(h.ok ? 'All connections are working.' : 'Problems: ' + h.problems.join('; '), !h.ok);
        }
        case 'cleartests':
          await store.db.batch([
            store.db.prepare("DELETE FROM cards WHERE date IN (SELECT date FROM posts WHERE mode = 'test')"),
            store.db.prepare("DELETE FROM posts WHERE mode = 'test'"),
          ]);
          return back('Test posts deleted.');
        default: return back('Unknown action.', true);
      }
    } catch (e) { return back(e.message || String(e), true); }
  }

  if (path !== '/tax360/setup') return seeOther('/tax360/setup');
  const t = et(engine.clock());
  const last = await store.get('last_tick');
  const posts = (await store.db.prepare('SELECT date, mode, title, token, status, tg_state, fb_state, site_state, site_verified, drive_state FROM posts ORDER BY date DESC LIMIT 20').all()).results;
  const gEmail = await store.get('g_email');
  return html(pages.controlPage({
    csrf: s.csrf, flash: url.searchParams.get('m'), error: url.searchParams.get('e'),
    mode: await store.mode(), paused: !!(await store.get('paused')), lastTick: last ? last.slice(0, 16).replace('T', ' ') + ' UTC' : null,
    tickFresh: !!last && Date.now() - new Date(last) < 300000, health: JSON.parse((await store.get('health')) || 'null'),
    tg: { ok: !!(await store.get('tg_token')) && !!(await store.get('tg_owner_chat')), has: !!(await store.get('tg_token')), chat: !!(await store.get('tg_owner_chat')), channel: await engine.cfg('tg_channel'), code: tgCode,
      text: (await store.get('tg_token')) ? ((await store.get('tg_owner_chat')) ? 'connected' : 'bot saved; private chat not set yet') : 'not connected' },
    fb: { ok: !!(await store.get('fb_page_token')), appId: (await store.get('fb_app_id')) || '', hasSecret: !!(await store.get('fb_app_secret')), pageId: await engine.cfg('fb_page_id'), text: (await store.get('fb_page_token')) ? 'connected' : 'not connected' },
    g: { ok: !!(await store.get('g_refresh')), clientId: (await store.get('g_client_id')) || '', hasSecret: !!(await store.get('g_client_secret')), text: gEmail ? 'connected as ' + gEmail : 'not connected' },
    redirect, draftKey: env.DRAFT_KEY, posts, events: await store.recentEvents(40), today: t.date, T,
  }));
}
