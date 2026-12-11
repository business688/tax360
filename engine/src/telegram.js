// Telegram Bot API, called directly (no Zapier).
//
// Every call returns one of:
//   { ok: true,  result }                      - Telegram accepted it
//   { ok: false, sent: 'no',      error }      - Telegram refused it; nothing was posted, safe to retry
//   { ok: false, sent: 'unknown', error }      - no clear answer; it may or may not have posted
// The engine never re-sends after 'unknown' without first reading the channel back.
import { plainText, normSpace, safeFetch } from './util.js';

export class Telegram {
  constructor(token, fetcher = safeFetch) {
    this.base = `https://api.telegram.org/bot${token}/`;
    this.f = fetcher;
  }

  async call(method, body) {
    let res;
    try {
      const init = body instanceof FormData
        ? { method: 'POST', body }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) };
      res = await this.f(this.base + method, { ...init, signal: AbortSignal.timeout(20000) });
    } catch (e) {
      return { ok: false, sent: 'unknown', error: 'network: ' + (e && e.message ? e.message : e) };
    }
    let j = null;
    try { j = await res.json(); } catch { /* not JSON */ }
    if (j && j.ok) return { ok: true, result: j.result };
    if (j && j.error_code >= 400 && j.error_code < 500) {
      return { ok: false, sent: 'no', code: j.error_code, error: `${j.error_code} ${j.description || ''}`.trim(), retryAfter: j.parameters && j.parameters.retry_after };
    }
    return { ok: false, sent: 'unknown', error: `HTTP ${res.status}${j && j.description ? ' ' + j.description : ''}` };
  }

  getMe() { return this.call('getMe'); }
  getChat(chat) { return this.call('getChat', { chat_id: chat }); }
  getUpdates() { return this.call('getUpdates', { limit: 50, timeout: 0 }); }

  sendMessage(chat, html) {
    return this.call('sendMessage', { chat_id: chat, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  }

  sendPhoto(chat, bytes, captionHtml) {
    const fd = new FormData();
    fd.set('chat_id', String(chat));
    fd.set('photo', new Blob([bytes], { type: 'image/png' }), 'tax360.png');
    if (captionHtml) { fd.set('caption', captionHtml); fd.set('parse_mode', 'HTML'); }
    return this.call('sendPhoto', fd);
  }
}

// Reads the public channel page and reports whether text is visible on it.
// true = found, false = page read fine and the text is not there, null = could not read.
export async function channelShows(channel, needle, fetcher = safeFetch) {
  const name = String(channel || '').replace(/^@/, '');
  if (!/^[A-Za-z0-9_]{4,}$/.test(name) || !needle) return null;
  try {
    const r = await fetcher(`https://t.me/s/${name}`, { signal: AbortSignal.timeout(10000), headers: { 'cache-control': 'no-cache' } });
    if (!r.ok) return null;
    const html = await r.text();
    if (!html.includes('tgme_widget_message')) return null;
    const page = normSpace(plainText(html.replace(/<br\s*\/?>/g, ' ')));
    return page.includes(normSpace(needle));
  } catch { return null; }
}
