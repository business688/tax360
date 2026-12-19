// Everything a person reads: emails, the review page, the control room.
import { esc, niceDate, renderTgHtml, plainText } from './util.js';

const INK = '#14333F', BRASS = '#2E6B80', PAPER = '#F6F8F9', GREEN = '#1E7B4F', RED = '#B3261E', AMBER = '#8A5A00';

// ---- shared bits ---------------------------------------------------------------

const tag = (p) => (p.mode === 'test' ? '[TEST] ' : '');
const enHtml = (en) => esc(en).replace(/\r?\n/g, '<br>');
const mark = (ok) => (ok === true ? `<span style="color:${GREEN}">&#10003;</span>` : ok === false ? `<span style="color:${RED}">&#10007;</span>` : '<span style="color:#888">&ndash;</span>');

function shell(title, body, { refresh = 0 } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ''}<title>${esc(title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:${PAPER};color:${INK};font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
.top{background:${INK};color:#fff;padding:14px 20px;font-weight:600;letter-spacing:.06em}
.wrap{max-width:720px;margin:0 auto;padding:20px}
.box{background:#fff;border:1px solid #dbe4e8;border-radius:12px;padding:18px;margin:0 0 16px}
h1{font-size:22px;margin:0 0 6px}h2{font-size:16px;margin:0 0 10px;text-transform:uppercase;letter-spacing:.08em;color:${BRASS}}
label{display:block;font-weight:600;margin:12px 0 4px}small,.muted{color:#5C6B78}
input[type=text],input[type=password],textarea{width:100%;padding:10px;border:1px solid #b9c7ce;border-radius:8px;font:inherit}
textarea{min-height:220px}
button,.btn{display:inline-block;border:0;border-radius:10px;padding:14px 22px;font:600 17px system-ui;cursor:pointer;text-decoration:none;margin:6px 8px 6px 0}
.go{background:${GREEN};color:#fff}.alt{background:#e6edef;color:${INK}}.no{background:#fff;color:${RED};border:1px solid ${RED}}
.note{border-left:4px solid ${AMBER};background:#fff8e6;padding:10px 14px;border-radius:6px;margin:0 0 16px}
.err{border-left:4px solid ${RED};background:#fdecea;padding:10px 14px;border-radius:6px;margin:0 0 16px}
.ok{border-left:4px solid ${GREEN};background:#e9f6ef;padding:10px 14px;border-radius:6px;margin:0 0 16px}
img.card{display:block;width:100%;max-width:360px;border-radius:10px;margin:0 auto 12px}
table{border-collapse:collapse;width:100%}td,th{padding:7px 8px;border-bottom:1px solid #e3eaed;text-align:left;font-size:14px;vertical-align:top}
code{background:#eef3f4;padding:2px 6px;border-radius:5px;word-break:break-all}
</style></head><body><div class="top">TAX360 DESK</div><div class="wrap">${body}</div></body></html>`;
}

function mail(inner) {
  return `<div style="background:${PAPER};padding:16px;font:16px/1.55 Arial,Helvetica,sans-serif;color:${INK}">
<div style="max-width:640px;margin:0 auto;background:#fff;border:1px solid #dbe4e8;border-radius:12px;padding:22px">${inner}
<p style="color:#8a98a3;font-size:12px;margin:22px 0 0">TAX360 Desk &middot; automatic message from your posting program on shdadvisory.com</p></div></div>`;
}

const button = (href, label, bg, fg = '#fff', border = bg) =>
  `<a href="${esc(href)}" style="display:inline-block;background:${bg};color:${fg};border:1px solid ${border};text-decoration:none;font-weight:bold;font-size:17px;padding:14px 24px;border-radius:10px;margin:4px 8px 4px 0">${label}</a>`;

export function whenLine(p, t) {
  if (p.mode === 'test') return 'TEST MODE: on approval this goes to your private Telegram chat and an unpublished Facebook post. Nothing public.';
  if (p.date === t.date && t.hm >= 12 * 60) return 'It is past 12:00 PM ET, so this posts right after you approve (until 8:00 PM ET).';
  return `Posts ${p.date === t.date ? 'today' : 'on ' + niceDate(p.date)} at 12:00 PM ET once approved. No approval, no post.`;
}

function draftBlocks(p, cardUrl) {
  const warn = p.warnings ? `<div style="border-left:4px solid ${AMBER};background:#fff8e6;padding:10px 14px;margin:0 0 16px"><b>Check before approving:</b><br>${esc(p.warnings).replace(/\n/g, '<br>')}</div>` : '';
  const card = p.has_card ? `<p style="text-align:center"><img src="${esc(cardUrl)}" alt="Card" width="320" style="max-width:100%;border-radius:10px"></p>`
    : '<p style="color:#8A5A00"><b>No card:</b> this would go out as text only.</p>';
  return `${warn}${card}
<h3 style="color:${BRASS};font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin:18px 0 6px">Facebook + website (English)</h3>
<div>${enHtml(p.en)}</div>
<h3 style="color:${BRASS};font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin:18px 0 6px">Telegram (Russian)</h3>
<div>${renderTgHtml(p.ru)}</div>
${p.source ? `<p style="color:#5C6B78;font-size:13px"><b>Source checked:</b> ${esc(p.source)}</p>` : ''}`;
}

// ---- emails ------------------------------------------------------------------------

export function reviewEmail(p, urls, t, reminder = false) {
  const kind = p.type === 'economic' ? 'Economic update' : p.type === 'special' ? 'Special post' : 'Tax tip';
  return {
    subject: `${tag(p)}${reminder ? 'Reminder: ' : ''}TAX360 to approve - ${niceDate(p.date)}: ${p.title}`,
    html: mail(`<h1 style="font-size:20px;margin:0 0 4px">${reminder ? 'Still waiting for your approval' : kind + ' ready for your approval'}</h1>
<p style="margin:0 0 14px;color:#5C6B78">${esc(niceDate(p.date))} &middot; ${esc(p.title)}</p>
<p style="margin:0 0 6px">${button(urls.review + '?a=approve', 'Approve', GREEN)}${button(urls.review + '?a=skip', 'Skip', '#fff', RED, RED)}</p>
<p style="margin:0 0 18px;color:#5C6B78;font-size:14px">${esc(whenLine(p, t))} Either button opens a page where you confirm; you can also edit the text there.</p>
${draftBlocks(p, urls.card)}`),
  };
}

export function postedEmail(p, r) {
  const allGood = r.rows.every((x) => x.ok !== false);
  const head = p.status === 'failed' ? 'NOT POSTED' : allGood ? 'Posted' : 'Posted, with a problem';
  const rows = r.rows.map((x) => `<tr><td style="padding:6px 10px 6px 0;font-size:18px">${mark(x.ok)}</td><td style="padding:6px 10px 6px 0"><b>${esc(x.name)}</b></td><td style="padding:6px 0">${x.link ? `<a href="${esc(x.link)}">${esc(x.text)}</a>` : esc(x.text)}</td></tr>`).join('');
  return {
    subject: `${tag(p)}TAX360 ${head.toLowerCase()} - ${niceDate(p.date)}: ${p.title}`,
    html: mail(`<h1 style="font-size:20px;margin:0 0 4px;color:${allGood ? GREEN : RED}">${head}</h1>
<p style="margin:0 0 14px;color:#5C6B78">${esc(niceDate(p.date))} &middot; ${esc(p.title)}</p>
<table style="border-collapse:collapse">${rows}</table>
${allGood ? '' : '<p>Anything marked with a cross needs a look. The program does not retry further on its own, so nothing will post twice.</p>'}`),
  };
}

export function alertEmail(subject, lines, link) {
  return {
    subject: 'TAX360 needs attention - ' + subject,
    html: mail(`<h1 style="font-size:20px;margin:0 0 10px;color:${RED}">${esc(subject)}</h1>
${lines.map((l) => `<p style="margin:0 0 10px">${esc(l)}</p>`).join('')}${link ? `<p>${button(link.href, link.label, INK)}</p>` : ''}`),
  };
}

export function scorecardEmail(week, health) {
  const cell = (v) => `<td style="padding:6px 8px;border-bottom:1px solid #e3eaed;text-align:center">${v}</td>`;
  const rows = week.map((d) => {
    const p = d.post;
    const state = !p ? '<b style="color:' + RED + '">no draft</b>' : esc(p.status);
    return `<tr><td style="padding:6px 8px;border-bottom:1px solid #e3eaed">${esc(niceDate(d.date).replace(/, \d{4}$/, ''))}<br><span style="color:#5C6B78;font-size:13px">${esc(p ? p.title : d.expected)}</span></td>
${cell(state)}${cell(mark(p ? p.tg_state === 'done' : null))}${cell(mark(p ? p.fb_state === 'done' : null))}${cell(mark(p ? p.site_state === 'done' && p.site_verified !== 0 : null))}${cell(mark(p ? p.drive_state === 'done' : null))}</tr>`;
  }).join('');
  const posted = week.filter((d) => d.post && d.post.status === 'posted').length;
  const th = (x) => `<th style="padding:6px 8px;border-bottom:2px solid ${INK};font-size:12px;text-transform:uppercase">${x}</th>`;
  return {
    subject: `TAX360 week scorecard: ${posted} of ${week.length} posted`,
    html: mail(`<h1 style="font-size:20px;margin:0 0 12px">This week: ${posted} of ${week.length} scheduled posts went out</h1>
<table style="border-collapse:collapse;width:100%"><tr>${th('Day')}${th('Result')}${th('Telegram')}${th('Facebook')}${th('Website')}${th('Drive')}</tr>${rows}</table>
<p style="margin:14px 0 0">${health && health.ok ? `<span style="color:${GREEN}">Connections checked this morning: all working.</span>` : `<span style="color:${RED}">Connection problems: ${esc(((health && health.problems) || ['no check recorded']).join('; '))}</span>`}</p>`),
  };
}

// ---- review page -------------------------------------------------------------------

export function reviewPage(p, { cardUrl, t, focus, flash, error, links }) {
  const inFlight = p.status === 'approved' && (p.tg_state || p.fb_state);
  const head = `<h1>${esc(p.title)}</h1><p class="muted">${esc(niceDate(p.date))}${p.mode === 'test' ? ' &middot; <b>TEST</b>' : ''}</p>
${flash ? `<div class="ok">${esc(flash)}</div>` : ''}${error ? `<div class="err">${esc(error).replace(/\n/g, '<br>')}</div>` : ''}`;
  const card = p.has_card ? `<img class="card" src="${esc(cardUrl)}" alt="Card">` : '<div class="note">No card: this would go out as text only.</div>';

  if (p.status === 'pending') {
    const skipFirst = focus === 'skip';
    return shell('Approve: ' + p.title, `${head}
${p.warnings ? `<div class="note"><b>Check before approving:</b><br>${esc(p.warnings).replace(/\n/g, '<br>')}</div>` : ''}
<form method="post"><div class="box">${card}
<p class="muted">${esc(whenLine(p, t))}</p>
<button class="${skipFirst ? 'alt' : 'go'}" name="action" value="approve">Approve &amp; post</button>
<button class="${skipFirst ? 'no' : 'alt'}" name="action" value="skip" onclick="return confirm('Skip this post? Nothing will go out.')">${skipFirst ? 'Confirm skip' : 'Skip'}</button></div>
<div class="box"><h2>Edit if needed</h2>
<label>Title (website headline)</label><input type="text" name="title" value="${esc(p.title)}" maxlength="90">
<label>Facebook + website (English, plain text)</label><textarea name="en">${esc(p.en)}</textarea>
<label>Telegram (Russian; &lt;b&gt;bold&lt;/b&gt; allowed)</label><textarea name="ru">${esc(p.ru)}</textarea>
<button class="alt" name="action" value="save">Save edits</button>
<button class="go" name="action" value="approve">Approve &amp; post</button>
<p><small>Approve always uses the text shown in these boxes.</small></p></div></form>`);
  }

  const st = (label, state, err, extra) => `<tr><td>${mark(state === 'done' ? true : state === 'failed' ? false : null)}</td><td><b>${label}</b></td><td>${state === 'done' ? (extra || 'posted') : state === 'failed' ? esc(err || 'failed') : state ? 'sending...' : 'waiting'}</td></tr>`;
  const table = `<table>${st('Telegram', p.tg_state, p.tg_error)}${st('Facebook', p.fb_state, p.fb_error, links.fb ? `<a href="${esc(links.fb)}">posted</a>` : '')}
${p.mode === 'live' && p.status === 'posted' ? st('Website', p.site_state === 'done' ? (p.site_verified === 0 ? 'failed' : 'done') : p.site_state, p.site_error || 'page not visible yet', `<a href="${esc(links.site)}">page</a>`) : ''}
${st('Drive archive', p.drive_state, p.drive_error, links.drive ? `<a href="${esc(links.drive)}">file</a>` : 'saved')}</table>`;

  if (p.status === 'approved' && !inFlight) {
    return shell('Approved: ' + p.title, `${head}<div class="ok"><b>Approved.</b> ${esc(whenLine(p, t).replace(' once approved', '').replace('No approval, no post.', ''))}</div>
<div class="box">${card}<form method="post"><button class="no" name="action" value="skip" onclick="return confirm('Cancel this post? Nothing will go out.')">Cancel - do not post</button></form></div>`, { refresh: p.mode === 'test' ? 5 : 0 });
  }
  if (inFlight) return shell('Posting: ' + p.title, `${head}<div class="ok"><b>Approved. Posting now...</b> This page updates by itself.</div><div class="box">${table}</div>`, { refresh: 5 });
  if (p.status === 'posted' || p.status === 'failed') {
    return shell(p.title, `${head}<div class="${p.status === 'posted' ? 'ok' : 'err'}"><b>${p.status === 'posted' ? 'Posted.' : 'Not posted.'}</b> ${p.closed_at ? '' : 'Finishing the website and Drive steps...'}</div><div class="box">${table}</div>`, { refresh: p.closed_at ? 0 : 10 });
  }
  return shell(p.title, `${head}<div class="note"><b>${p.status === 'skipped' ? 'Skipped.' : 'Expired: it was not approved by 8:00 PM ET.'}</b> Nothing was posted. The draft is kept in your Drive archive.</div>`);
}

export const messagePage = (title, text, status = 200) =>
  new Response(shell(title, `<div class="box"><h1>${esc(title)}</h1><p>${esc(text)}</p></div>`), { status, headers: htmlHeaders() });

export const htmlHeaders = (extra = {}) => ({
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow', 'x-frame-options': 'DENY', ...extra,
});

// ---- control room ------------------------------------------------------------------

export function claimPage(k, error) {
  return shell('TAX360 setup', `<div class="box"><h1>Create your passphrase</h1>
<p>This protects the TAX360 control room. Choose something only you know (12+ characters). The link you just opened stops working once this is set.</p>
${error ? `<div class="err">${esc(error)}</div>` : ''}
<form method="post" action="/tax360/setup/claim"><input type="hidden" name="k" value="${esc(k)}">
<label>Passphrase</label><input type="password" name="pass" minlength="12" required autocomplete="new-password">
<label>Repeat it</label><input type="password" name="pass2" minlength="12" required autocomplete="new-password">
<button class="go">Save passphrase</button></form></div>`);
}

export function loginPage(error) {
  return shell('TAX360 control room', `<div class="box"><h1>TAX360 control room</h1>${error ? `<div class="err">${esc(error)}</div>` : ''}
<form method="post" action="/tax360/setup/login"><label>Passphrase</label><input type="password" name="pass" required autocomplete="current-password">
<button class="go">Open</button></form></div>`);
}

export function controlPage(v) {
  const f = (action, inner, label, cls = 'alt') => `<form method="post" action="/tax360/setup/do"><input type="hidden" name="csrf" value="${v.csrf}"><input type="hidden" name="do" value="${action}">${inner}<button class="${cls}">${label}</button></form>`;
  const state = (ok, text) => `<p>${mark(ok)} ${text}</p>`;
  const postRows = v.posts.map((p) => `<tr><td>${esc(p.date)}${p.mode === 'test' ? ' <small>test</small>' : ''}</td><td><a href="/tax360/r/${esc(p.token)}">${esc(p.title)}</a></td><td>${esc(p.status)}</td><td>${mark(p.tg_state === 'done' ? true : p.tg_state === 'failed' ? false : null)}</td><td>${mark(p.fb_state === 'done' ? true : p.fb_state === 'failed' ? false : null)}</td><td>${mark(p.site_state === 'done' ? p.site_verified !== 0 : p.site_state === 'failed' ? false : null)}</td><td>${mark(p.drive_state === 'done' ? true : p.drive_state === 'failed' ? false : null)}</td></tr>`).join('');
  const events = v.events.map((e) => `<tr><td><small>${esc(e.at.slice(5, 16).replace('T', ' '))}</small></td><td>${esc(e.date || '')}</td><td>${esc(e.kind)}</td><td><small>${esc(e.detail || '')}</small></td></tr>`).join('');
  return shell('TAX360 control room', `<h1>TAX360 control room</h1>
${v.flash ? `<div class="ok">${esc(v.flash)}</div>` : ''}${v.error ? `<div class="err">${esc(v.error)}</div>` : ''}
<div class="box"><h2>Status</h2>
${state(v.mode === 'live', v.mode === 'live' ? '<b>LIVE</b>: approved posts go to the public channel and Page.' : '<b>TEST MODE</b>: nothing is posted publicly.')}
${state(v.tickFresh, 'Scheduler last ran ' + esc(v.lastTick || 'never'))}
${state(v.tg.ok, 'Telegram: ' + esc(v.tg.text))}${state(v.fb.ok, 'Facebook: ' + esc(v.fb.text))}${state(v.g.ok, 'Google (email, Drive, website feed): ' + esc(v.g.text))}
${v.health ? `<p class="muted">Last connection check ${esc(v.health.at.slice(0, 16).replace('T', ' '))} UTC: ${v.health.ok ? 'all working' : esc(v.health.problems.join('; '))}</p>` : ''}
${f('check', '', 'Check connections now')}
${v.mode === 'live' ? f('mode', '<input type="hidden" name="mode" value="test">', 'Switch to test mode') : f('mode', '<input type="hidden" name="mode" value="live">', 'Go live', 'go')}
${v.paused ? f('pause', '<input type="hidden" name="paused" value="">', 'Resume posting', 'go') : f('pause', '<input type="hidden" name="paused" value="1">', 'Pause (vacation)')}</div>

<div class="box"><h2>1. Telegram</h2>
<p class="muted">In Telegram open <b>@BotFather</b>, send <code>/mybots</code>, pick the bot that posts to the TAX360 channel, then <b>API Token</b>. Paste it here. The bot must be an admin of the channel.</p>
${f('telegram', `<label>Bot token</label><input type="password" name="token" autocomplete="off" placeholder="${v.tg.has ? 'saved - leave blank to keep' : '123456:ABC...'}">
<label>Channel</label><input type="text" name="channel" value="${esc(v.tg.channel)}">`, 'Save Telegram')}
<p class="muted">Then open your bot in Telegram, press <b>Start</b>, send it this code: <code>${esc(v.tg.code)}</code> and click below. That private chat receives test posts and emergency alerts.${v.tg.chat ? ' <b>Private chat is set.</b>' : ''}</p>
${f('tgchat', '', 'Find my private chat')}${v.tg.chat ? f('tgtest', '', 'Send me a test message') : ''}</div>

<div class="box"><h2>2. Google</h2>
<p class="muted">Create an OAuth client (type: Web application, audience: Internal) in Google Cloud and add this redirect address:<br><code>${esc(v.redirect)}</code></p>
${f('google', `<label>Client ID</label><input type="text" name="client_id" value="${esc(v.g.clientId)}" autocomplete="off">
<label>Client secret</label><input type="password" name="client_secret" autocomplete="off" placeholder="${v.g.hasSecret ? 'saved - leave blank to keep' : ''}">`, 'Save Google client')}
${v.g.clientId && v.g.hasSecret ? `<a class="btn go" href="/tax360/setup/google">Connect Google${v.g.ok ? ' again' : ''}</a>` : ''}</div>

<div class="box"><h2>3. Facebook</h2>
<p class="muted">From your Meta app: the App ID and App secret (App settings, Basic), and a user token from the Graph API Explorer with <code>pages_show_list</code>, <code>pages_read_engagement</code>, <code>pages_manage_posts</code>. The program swaps it for a long-lived Page token and discards it.</p>
${f('facebook', `<label>App ID</label><input type="text" name="app_id" value="${esc(v.fb.appId)}" autocomplete="off">
<label>App secret</label><input type="password" name="app_secret" autocomplete="off" placeholder="${v.fb.hasSecret ? 'saved - leave blank to keep' : ''}">
<label>User token from Graph API Explorer</label><input type="password" name="user_token" autocomplete="off">
<label>Page ID</label><input type="text" name="page_id" value="${esc(v.fb.pageId)}">`, 'Connect Facebook')}</div>

<div class="box"><h2>4. Drafting key</h2>
<p class="muted">When Claude opens a secure form asking for the TAX360 drafting key, copy this value into it. Do not paste it into a chat.</p>
<details><summary>Show the key</summary><p><code>${esc(v.draftKey)}</code></p></details></div>

<div class="box"><h2>Recent posts</h2><table><tr><th>Date</th><th>Title</th><th>Status</th><th>TG</th><th>FB</th><th>Web</th><th>Drive</th></tr>${postRows || '<tr><td colspan="7">None yet.</td></tr>'}</table>
${f('cleartests', '', 'Delete test posts')}</div>
<div class="box"><h2>Activity log</h2><table>${events}</table></div>`);
}

export const tgAlertText = (subject, lines, href) => `<b>TAX360 needs attention</b>\n${esc(subject)}\n\n${lines.map((l) => esc(plainText(l))).join('\n')}${href ? `\n\n${esc(href)}` : ''}`;
