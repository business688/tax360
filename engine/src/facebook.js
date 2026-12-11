// Facebook Page publishing through the Graph API, called directly (no Zapier).
// Same result contract as telegram.js: { ok } | { sent:'no' } | { sent:'unknown' }.
import { normSpace, safeFetch } from './util.js';

const AUTH_CODES = new Set([10, 102, 190, 200, 283]); // token or permission problems: retrying cannot help

export class Facebook {
  constructor({ pageId, token, version, fetcher = safeFetch }) {
    this.page = pageId;
    this.token = token;
    this.base = 'https://graph.facebook.com/' + (version ? version.replace(/^\/|\/$/g, '') + '/' : '');
    this.f = fetcher;
  }

  async req(method, path, body) {
    let res;
    try {
      const url = new URL(this.base + path);
      const init = { method, signal: AbortSignal.timeout(25000) };
      if (method === 'GET') {
        for (const [k, v] of Object.entries(body || {})) url.searchParams.set(k, v);
        url.searchParams.set('access_token', this.token);
      } else {
        const fd = body instanceof FormData ? body : new FormData();
        if (!(body instanceof FormData)) for (const [k, v] of Object.entries(body || {})) fd.set(k, String(v));
        fd.set('access_token', this.token);
        init.body = fd;
      }
      res = await this.f(url.toString(), init);
    } catch (e) {
      return { ok: false, sent: 'unknown', error: 'network: ' + (e && e.message ? e.message : e) };
    }
    let j = null;
    try { j = await res.json(); } catch { /* not JSON */ }
    if (res.ok && j && !j.error) return { ok: true, result: j };
    const err = (j && j.error) || {};
    const error = `${err.code || res.status} ${err.message || 'HTTP ' + res.status}`.slice(0, 400);
    // 5xx and Facebook's "unknown / service" codes can happen after the post was created.
    if (res.status >= 500 || err.code === 1 || err.code === 2 || !j) return { ok: false, sent: 'unknown', error };
    return { ok: false, sent: 'no', code: err.code, auth: AUTH_CODES.has(err.code), error };
  }

  // Photo post with the text as its caption. Returns result.post_id ("<page>_<post>") when published.
  postPhoto(bytes, caption, published = true) {
    const fd = new FormData();
    fd.set('source', new Blob([bytes], { type: 'image/png' }), 'tax360.png');
    fd.set('caption', caption);
    fd.set('published', published ? 'true' : 'false');
    return this.req('POST', `${this.page}/photos`, fd);
  }

  postText(message, published = true) {
    return this.req('POST', `${this.page}/feed`, { message, published: published ? 'true' : 'false' });
  }

  get(id, fields) { return this.req('GET', id, { fields }); }

  // Looks for a just-published post by its opening text. true / false / null (could not read).
  async findRecent(needle) {
    const r = await this.req('GET', `${this.page}/published_posts`, { fields: 'id,message,created_time', limit: '10' });
    if (!r.ok) return { found: null };
    const n = normSpace(needle);
    const hit = (r.result.data || []).find((p) => normSpace(p.message).includes(n));
    return { found: !!hit, id: hit ? hit.id : null };
  }

  check() { return this.get(this.page, 'id,name'); }
}

// One-time setup: turn a short-lived user token into a long-lived Page token.
export async function pageTokenFromUserToken({ appId, appSecret, userToken, pageId, version, fetcher = safeFetch }) {
  const base = 'https://graph.facebook.com/' + (version ? version + '/' : '');
  const q = new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: appId, client_secret: appSecret, fb_exchange_token: userToken });
  const a = await (await fetcher(base + 'oauth/access_token?' + q)).json();
  if (!a.access_token) throw new Error('Facebook did not accept the token: ' + ((a.error && a.error.message) || 'unknown error'));
  const b = await (await fetcher(`${base}${pageId}?fields=access_token,name&access_token=${encodeURIComponent(a.access_token)}`)).json();
  if (!b.access_token) throw new Error('Could not get access to the Page: ' + ((b.error && b.error.message) || 'is this account an admin of the Page?'));
  return { token: b.access_token, name: b.name };
}
