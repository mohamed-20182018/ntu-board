/* Request and response plumbing: body parsing with size limits, cookies, JSON replies, security checks.
   Bodies are always read from the raw request stream (req.body is never touched), so this works the same
   locally and on Vercel. */
const { HttpError } = require('./util');

const JSON_LIMIT = 64 * 1024;          // 64 KB is plenty for any form on the site
const UPLOAD_LIMIT = 4 * 1024 * 1024;  // Vercel functions accept at most 4.5 MB per request

const isProd = () => process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production' || process.env.VERCEL_ENV === 'preview';
const COOKIE = () => (isProd() ? '__Host-board_sid' : 'board_sid'); // __Host- = only this exact site, HTTPS, whole path

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0, done = false;
    /* Over the limit: stop keeping the data and answer 413. The rest is read and thrown away so the reply still reaches the browser
       (Vercel itself refuses anything over 4.5 MB). */
    req.on('data', c => { if (done) return; n += c.length; if (n > limit) { done = true; chunks.length = 0; reject(new HttpError(413, 'too_large', 'That request is too large.')); } else chunks.push(c); });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', e => { if (!done) { done = true; reject(e); } });
  });
}

/* JSON bodies only, and only with a JSON content type (blocks form posts from other sites). */
async function jsonBody(req) {
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (!ct.startsWith('application/json')) {
    const len = Number(req.headers['content-length'] || 0);
    if (!len) return {};
    throw new HttpError(415, 'unsupported_type', 'Send JSON.');
  }
  const raw = await readRaw(req, JSON_LIMIT);
  if (!raw || !raw.length) return {};
  if (raw.length > JSON_LIMIT) throw new HttpError(413, 'too_large', 'That request is too large.');
  try { const v = JSON.parse(raw.toString('utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  catch (_) { throw new HttpError(400, 'validation_failed', 'The request body is not valid JSON.'); }
}

/* One file + a few small fields from multipart/form-data. */
function fileBody(req) {
  const Busboy = require('busboy');
  return new Promise((resolve, reject) => {
    let bb;
    try { bb = Busboy({ headers: req.headers, limits: { files: 1, fileSize: UPLOAD_LIMIT, fields: 4, fieldSize: 200, parts: 6 } }); }
    catch (_) { return reject(new HttpError(415, 'unsupported_type', 'Send the picture as a file upload.')); }
    const out = { fields: {}, file: null }; let tooBig = false;
    bb.on('field', (name, val) => { out.fields[name] = val; });
    bb.on('file', (name, stream) => {
      const chunks = [];
      stream.on('data', c => chunks.push(c));
      stream.on('limit', () => { tooBig = true; });
      stream.on('end', () => { if (name === 'file') out.file = Buffer.concat(chunks); });
    });
    bb.on('error', () => reject(new HttpError(400, 'validation_failed', 'That upload could not be read.')));
    bb.on('close', () => tooBig ? reject(new HttpError(413, 'too_large', 'That picture is too large (max 4 MB).')) : resolve(out));
    req.pipe(bb);
  });
}

function cookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) { const k = p.slice(0, i).trim(); if (!(k in out)) { try { out[k] = decodeURIComponent(p.slice(i + 1).trim()); } catch (_) {} } } });
  return out;
}
function sessionCookie(value, maxAgeSec) {
  const parts = [`${COOKIE()}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (isProd()) parts.push('Secure');
  return parts.join('; ');
}

/* Changes must come from our own pages. Browsers always send Origin on these requests,
   and another site cannot fake it. Together with SameSite cookies this stops cross-site request forgery. */
function checkOrigin(req) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
  const origin = req.headers.origin;
  if (!origin) throw new HttpError(403, 'forbidden', 'Missing origin.');
  let host;
  try { host = new URL(origin).host; } catch (_) { throw new HttpError(403, 'forbidden', 'Bad origin.'); }
  const allowed = new Set([req.headers['x-forwarded-host'], req.headers.host].filter(Boolean).map(h => String(h).split(',')[0].trim()));
  if (process.env.APP_URL) { try { allowed.add(new URL(process.env.APP_URL).host); } catch (_) {} }
  if (!allowed.has(host)) throw new HttpError(403, 'forbidden', 'Requests must come from the Board.');
}

/* A quick per-IP limit on every request, kept in memory (each server instance counts separately).
   It's generous, so many students behind one campus connection are fine, but it stops one machine hammering the API.
   The stricter limits on logins, sign-ups and so on are kept in the database (security.js). */
const hits = new Map();
const PER_MIN = 600;
function floodCheck(ip) {
  const now = Date.now(), win = Math.floor(now / 60000);
  let h = hits.get(ip);
  if (!h || h.win !== win) { h = { win, n: 0 }; hits.set(ip, h); }
  if (hits.size > 20000) for (const [k, v] of hits) if (v.win !== win) hits.delete(k);
  if (++h.n > PER_MIN) throw new HttpError(429, 'rate_limited', 'Too many requests. Wait a minute and try again.');
}

function clientIp(req) {
  return String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || (req.socket && req.socket.remoteAddress) || 'unknown').trim();
}

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'"
};
function send(res, status, body, extraHeaders) {
  const headers = Object.assign({}, SECURITY_HEADERS, extraHeaders || {});
  if (status === 204 || body === undefined || body === null) { res.writeHead(status === 200 && body == null ? 204 : status, headers); return res.end(); }
  headers['Content-Type'] = 'application/json; charset=utf-8';
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

module.exports = { jsonBody, fileBody, cookies, sessionCookie, checkOrigin, clientIp, floodCheck, send, COOKIE, isProd };
