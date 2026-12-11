// Google: Gmail (send only), Drive (files this app creates), Sheets (the website feed).
import { b64encode, b64url, utf8, randomHex, safeFetch } from './util.js';

export const SCOPES = [
  'openid', 'email',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/spreadsheets',
].join(' ');

export function authUrl(clientId, redirect, state) {
  const q = new URLSearchParams({
    client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPES,
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
  });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + q;
}

export async function exchangeCode({ clientId, clientSecret, code, redirect, fetcher = safeFetch }) {
  const r = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirect, grant_type: 'authorization_code' }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error('Google sign-in failed: ' + (j.error_description || j.error || r.status));
  return j;
}

export class GoogleError extends Error {
  constructor(message, status, auth = false) { super(message); this.status = status; this.auth = auth; }
}

export class Google {
  constructor(store, fetcher = safeFetch) { this.store = store; this.f = fetcher; this.tok = null; }

  async configured() { return !!(await this.store.get('g_refresh')); }

  async access(force = false) {
    if (this.tok && !force) return this.tok;
    if (!force) {
      const cached = await this.store.get('g_access');
      if (cached && Date.now() < Number((await this.store.get('g_access_exp')) || 0) - 120000) return (this.tok = cached);
    }
    const refresh = await this.store.get('g_refresh');
    if (!refresh) throw new GoogleError('Google is not connected yet', 0, true);
    let r, j;
    try {
      r = await this.f('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15000),
        body: new URLSearchParams({
          client_id: await this.store.get('g_client_id'), client_secret: await this.store.get('g_client_secret'),
          refresh_token: refresh, grant_type: 'refresh_token',
        }),
      });
      j = await r.json();
    } catch (e) { throw new GoogleError('Google token request failed: ' + e.message, 0); }
    if (!j.access_token) throw new GoogleError('Google refused the saved sign-in: ' + (j.error_description || j.error || r.status), r.status, r.status === 400 || r.status === 401);
    await this.store.set('g_access', j.access_token);
    await this.store.set('g_access_exp', String(Date.now() + (j.expires_in || 3000) * 1000));
    return (this.tok = j.access_token);
  }

  async api(method, url, { json, body, headers } = {}, retried = false) {
    const h = { authorization: 'Bearer ' + (await this.access()), ...(headers || {}) };
    if (json !== undefined) h['content-type'] = 'application/json';
    let r;
    try {
      r = await this.f(url, { method, headers: h, body: json !== undefined ? JSON.stringify(json) : body, signal: AbortSignal.timeout(25000) });
    } catch (e) { throw new GoogleError('Google request failed: ' + e.message, 0); }
    if (r.status === 401 && !retried) { await this.access(true); return this.api(method, url, { json, body, headers }, true); }
    const text = await r.text();
    let j = null;
    try { j = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
    if (!r.ok) throw new GoogleError(`Google ${r.status}: ${(j && j.error && (j.error.message || j.error.status)) || text.slice(0, 200)}`, r.status, r.status === 401 || r.status === 403);
    return j || {};
  }

  async userEmail() {
    return (await this.api('GET', 'https://www.googleapis.com/oauth2/v3/userinfo')).email || null;
  }

  // ---- Gmail ----------------------------------------------------------------
  async sendMail({ to, subject, html }) {
    const from = await this.store.get('g_email');
    const b64 = b64encode(utf8(html)).replace(/(.{76})/g, '$1\r\n');
    const mime = [
      `From: "TAX360 Desk" <${from}>`, `To: ${to}`,
      `Subject: =?UTF-8?B?${b64encode(utf8(subject))}?=`,
      'MIME-Version: 1.0', 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64,
    ].join('\r\n');
    return this.api('POST', 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { json: { raw: b64url(utf8(mime)) } });
  }

  // ---- Drive ----------------------------------------------------------------
  async driveFind(name, parent) {
    const q = `name = '${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and trashed = false` + (parent ? ` and '${parent}' in parents` : '');
    const j = await this.api('GET', 'https://www.googleapis.com/drive/v3/files?fields=files(id,name,webViewLink)&pageSize=5&q=' + encodeURIComponent(q));
    return (j.files && j.files[0]) || null;
  }

  async driveFolder(name, parent) {
    const hit = await this.driveFind(name, parent);
    if (hit) return hit.id;
    const j = await this.api('POST', 'https://www.googleapis.com/drive/v3/files?fields=id', {
      json: { name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) },
    });
    return j.id;
  }

  // Upload a file. If one with this name is already in the folder it is reused, so a retry
  // after a half-finished run cannot leave duplicates.
  async driveUpload({ name, parent, mime, data, asGoogleDoc = false }) {
    const hit = await this.driveFind(name, parent);
    if (hit) return hit;
    const boundary = 'tax360' + randomHex(8);
    const meta = { name, parents: [parent], ...(asGoogleDoc ? { mimeType: 'application/vnd.google-apps.document' } : {}) };
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
      data, `\r\n--${boundary}--`,
    ]);
    return this.api('POST', 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
      body, headers: { 'content-type': `multipart/related; boundary=${boundary}` },
    });
  }

  driveShareAnyone(id) {
    return this.api('POST', `https://www.googleapis.com/drive/v3/files/${id}/permissions`, { json: { role: 'reader', type: 'anyone' } });
  }

  // ---- Sheets: the website's feed -------------------------------------------
  // Writes one row per tab for `date`. If the date is already there the same row is
  // overwritten (never a second row), so this is safe to run twice.
  async writeFeed({ sheetId, feedGid, postsGid, date, fbPostId, title, cardId, fileName, bodyEn, stats }) {
    const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}`;
    const meta = await this.api('GET', `${base}?fields=sheets.properties(sheetId,title,gridProperties.rowCount)`);
    const tab = (gid) => (meta.sheets || []).map((s) => s.properties).find((p) => String(p.sheetId) === String(gid));
    const feed = tab(feedGid), posts = tab(postsGid);
    if (!feed || !posts) throw new GoogleError('The website feed sheet is missing one of its tabs', 404);
    const q = (t) => encodeURIComponent(`'${t.title.replace(/'/g, "''")}'!A:A`);
    const cols = await this.api('GET', `${base}/values:batchGet?majorDimension=COLUMNS&valueRenderOption=UNFORMATTED_VALUE&ranges=${q(feed)}&ranges=${q(posts)}`);
    const serial = Math.round(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8)) / 86400000) + 25569;
    const rowFor = (i) => {
      const col = ((cols.valueRanges[i] || {}).values || [[]])[0] || [];
      let last = -1;
      col.forEach((v, r) => { if (r > 0 && (v === serial || String(v).trim() === date)) last = r; });
      return last >= 0 ? last : Math.max(col.length, 1);
    };
    const s = (v) => ({ userEnteredValue: { stringValue: String(v == null ? '' : v) } });
    const requests = [];
    const put = (t, row, values) => {
      if (row >= t.gridProperties.rowCount) requests.push({ appendDimension: { sheetId: t.sheetId, dimension: 'ROWS', length: row - t.gridProperties.rowCount + 50 } });
      requests.push({ updateCells: { start: { sheetId: t.sheetId, rowIndex: row, columnIndex: 0 }, rows: [{ values }], fields: 'userEnteredValue,userEnteredFormat.numberFormat' } });
    };
    const text = { userEnteredFormat: { numberFormat: { type: 'TEXT' } } };
    // Feed tab keeps real dates in column A (the site reads the column as a date column).
    put(feed, rowFor(0), [
      { userEnteredValue: { numberValue: serial }, userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'yyyy-mm-dd' } } },
      { ...s(fbPostId), ...text }, { ...s(title), ...text },
    ]);
    put(posts, rowFor(1), [date, cardId, fileName, title, bodyEn, stats, fbPostId].map((v) => ({ ...s(v), ...text })));
    await this.api('POST', `${base}:batchUpdate`, { json: { requests } });
  }
}
