// Small pure helpers shared by every module. No I/O here.

export const TZ = 'America/New_York';

// Eastern-time view of an instant: { date:'YYYY-MM-DD', hm: minutes since midnight }.
export function et(now = new Date()) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: Number(p.hour) * 60 + Number(p.minute) };
}

export const HM = (h, m = 0) => h * 60 + m;

export function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T12:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

export function addDays(date, n) {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function dow(date) {
  return new Date(date + 'T12:00:00Z').getUTCDay(); // 0 = Sunday
}

// The posting calendar: tip on Mon/Wed/Fri, economic update on the first Monday.
export function expectedType(date) {
  const d = dow(date);
  if (d === 1 && Number(date.slice(8)) <= 7) return 'economic';
  return d === 1 || d === 3 || d === 5 ? 'tip' : 'none';
}

export function niceDate(date) {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });
}

export function esc(t) {
  return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}

// Same slug rule the website Worker uses, so both sides agree on page URLs.
export function slugify(title) {
  const s = String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s.slice(0, 60).replace(/-+$/, '') || 'post';
}

// ---- bytes / encoding -------------------------------------------------------

export function toBytes(v) {
  if (v == null) return null;
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (Array.isArray(v)) return Uint8Array.from(v);
  return null;
}

export function b64encode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function b64decode(str) {
  const bin = atob(String(str).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const b64url = (bytes) => b64encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const utf8 = (s) => new TextEncoder().encode(s);

export function randomHex(nBytes = 16) {
  const b = crypto.getRandomValues(new Uint8Array(nBytes));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function safeEqual(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ---- secrets at rest (AES-GCM, key = MASTER_KEY hex) --------------------------

async function aesKey(masterHex) {
  const raw = Uint8Array.from(masterHex.match(/.{2}/g).map((h) => parseInt(h, 16)));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(masterHex, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(masterHex), utf8(plain)));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return b64encode(out);
}

export async function unseal(masterHex, sealed) {
  const raw = b64decode(sealed);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, await aesKey(masterHex), raw.subarray(12));
  return new TextDecoder().decode(pt);
}

// ---- content checks -----------------------------------------------------------

export function pngInfo(bytes) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!bytes || bytes.length < 33 || sig.some((v, i) => bytes[i] !== v)) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR') return null;
  return { width: dv.getUint32(16), height: dv.getUint32(20) };
}

const TG_TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del', 'a', 'code', 'pre', 'blockquote', 'tg-spoiler']);

// Text as a reader sees it (tags removed, entities decoded).
export function plainText(html) {
  return String(html || '').replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&');
}

// Telegram rejects the whole message on malformed HTML, so check before sending.
export function telegramHtmlProblems(html) {
  const problems = [];
  const stack = [];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s[^<>]*)?)>/g;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[2].toLowerCase();
    if (!TG_TAGS.has(tag)) { problems.push(`tag <${tag}> is not allowed on Telegram (use <b>, <i>, <u>, <a href>)`); continue; }
    if (m[1]) { if (stack.pop() !== tag) problems.push(`closing </${tag}> does not match an opening tag`); } else stack.push(tag);
  }
  if (stack.length) problems.push(`unclosed tag <${stack[stack.length - 1]}>`);
  if (/[<>]/.test(html.replace(re, ''))) problems.push('a bare "<" or ">" must be written as &lt; or &gt;');
  return [...new Set(problems)];
}

// Escape "&" that is not already an entity (e.g. "R&D") so Telegram accepts it.
export const telegramSafe = (html) => String(html).replace(/&(?!(?:amp|lt|gt|quot|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');

const STOP = new Set(('the a an and or of for to in on at by with your you is are it its this that from as be can may ' +
  'how what when why not no new get got up out vs back just still before after tax taxes').split(' '));

export function titleWords(title) {
  return new Set(String(title || '').toLowerCase().replace(/[^a-z0-9$%]+/g, ' ').split(' ')
    .map((w) => w.replace(/(ing|ed|es|s)$/, '')).filter((w) => w.length > 2 && !STOP.has(w)));
}

// 0..1 overlap of the meaningful words in two titles (Jaccard). A short title whose
// words all appear in the other one counts as a repeat too.
export function titleSimilarity(a, b) {
  const A = titleWords(a), B = titleWords(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  const jaccard = both / (A.size + B.size - both);
  const small = Math.min(A.size, B.size);
  return small >= 3 && both === small ? Math.max(jaccard, 0.75) : jaccard;
}

// The subject a headline is about: form numbers, code sections and named rules.
// Two headlines that share one are the same topic, however differently worded
// ("1099-NEC line rose from $600 to $2,000" vs "Paid a contractor? The 1099 line is now $2,000").
const NAMED_SUBJECTS = [
  ['solo 401', 'solo-401k'], ['sep-ira', 'sep-ira'], ['sep ira', 'sep-ira'], ['simple ira', 'simple-ira'],
  ['hsa', 'hsa'], ['health savings', 'hsa'], ['qbi', 'qbi'], ['augusta', 'augusta'], ['qsehra', 'qsehra'],
  ['ichra', 'ichra'], ['qsbs', '1202'], ['trump account', 'trump-account'], ['roth conversion', 'roth-conversion'],
  ['catch-up', 'catch-up'], ['de minimis', 'de-minimis'], ['bonus depreciation', 'bonus-depreciation'],
  ['home office', 'home-office'], ['mileage', 'mileage'], ['reasonable comp', 'reasonable-comp'],
  ['reasonable salary', 'reasonable-comp'], ['salt', 'salt'], ['ptet', 'salt'], ['overtime', 'overtime'],
  ['startup cost', 'startup-costs'], ['start-up cost', 'startup-costs'], ['your kids', 'hire-kids'],
  ['your children', 'hire-kids'], ['business meal', 'meals'], ['like-kind', '1031'], ['hobby', '183'],
  ['wage base', 'ss-wage-base'], ['tax records', 'record-keeping'], ['keep records', 'record-keeping'],
  ['cost segregation', 'cost-seg'], ['cost-seg', 'cost-seg'], ['scholarship', 'scholarship-credit'],
  ['child care', '45f'], ['r&d', '174'], ['research cost', '174'], ['employee retention', 'erc'], ['erc', 'erc'],
  ['beneficial owner', 'boi'], ['boi', 'boi'], ['estimated tax', 'estimated-tax'], ['quarterly tax', 'estimated-tax'],
  ['tax payment is due', 'estimated-tax'], ['bad debt', 'bad-debt'], ['never paid you', 'bad-debt'],
  ['contractor or employee', 'worker-class'], ['penalty relief', 'penalty-relief'], ['first-time abatement', 'penalty-relief'],
  ['tuition', '127'], ['educational assistance', '127'], ['car loan', 'car-loan-interest'], ['new car', 'car-loan-interest'],
  ['tax-loss', 'tax-loss'], ['give stock', 'appreciated-stock'], ['gifts for clients', 'business-gifts'],
  ['business gift', 'business-gifts'], ['year-end bonus', 'year-end-bonus'], ['paypal', '1099-k'], ['venmo', '1099-k'],
];
export function subjectKeys(text) {
  const s = ' ' + String(text || '').toLowerCase().replace(/[’']/g, "'") + ' ';
  const keys = new Set();
  // Forms: 1099-NEC, 1099-K, W-2, W-9, 8283, CP321J. Bare years (19xx/20xx) are not forms.
  for (const m of s.matchAll(/(?<![$\d,.])\b(?:form\s+)?(\d{3,4}-[a-z]{1,4}|w-\d{1,2}|cp\d{2,4}[a-z]?|\d{4})\b(?![,.]\d)/g)) {
    if (!/^(19|20)\d\d$/.test(m[1])) keys.add(m[1]);
  }
  // Code sections: §179, IRC §183, Section 127.
  for (const m of s.matchAll(/(?:§+\s*|\bsection\s+|\birc\s+)(\d{2,4}[a-z]?)\b/g)) keys.add(m[1]);
  for (const [phrase, key] of NAMED_SUBJECTS) {
    const re = new RegExp('(^|[^a-z0-9])' + phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])');
    if (re.test(s)) keys.add(key);
  }
  // "1099" alone (no suffix) means the contractor form unless the headline is about 1099-K.
  if (keys.delete('1099') && !keys.has('1099-k')) keys.add('1099-nec');
  return keys;
}

// A stretch of plain words from a post, used to find it again when reading a channel back.
export function fingerprint(text) {
  const plain = plainText(text).replace(/\s+/g, ' ');
  const m = plain.match(/[\p{L}\p{N}][\p{L}\p{N} ,.:;!?%$()-]{28,}/u);
  return (m ? m[0] : plain).slice(0, 40).trim();
}

export const normSpace = (s) => String(s || '').replace(/\s+/g, ' ').trim();

export const wordCount = (s) => (plainText(s).match(/[\p{L}\p{N}][\p{L}\p{N}'’.,%$-]*/gu) || []).length;

// Workers refuse `obj.f = fetch; obj.f()` ("Illegal invocation"), so modules call this instead.
export const safeFetch = (url, init) => fetch(url, init);

export async function hmacHex(keyHex, msg) {
  const raw = Uint8Array.from(keyHex.match(/.{2}/g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8(msg)));
  return [...sig].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// Show Telegram HTML on a web page or in an email: everything is escaped, then only the
// plain formatting tags and http(s) links are let back through.
export function renderTgHtml(html) {
  let s = esc(html).replace(/&amp;(amp|lt|gt|quot|#\d+);/g, '&$1;');
  s = s.replace(/&lt;(\/?)(b|strong|i|em|u|ins|s|strike|del|code|pre|blockquote)&gt;/gi, '<$1$2>');
  s = s.replace(/&lt;a href=&quot;(https?:\/\/[^&<>]+?)&quot;&gt;/gi, '<a href="$1">').replace(/&lt;\/a&gt;/gi, '</a>');
  return s.replace(/\r?\n/g, '<br>');
}
