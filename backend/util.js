/* Small shared helpers: errors, input clean-up, ids, constants. */
const crypto = require('crypto');

class HttpError extends Error {
  constructor(status, code, message, fields) { super(message); this.status = status; this.code = code; this.fields = fields; }
}
const bad = (msg, fields) => new HttpError(400, 'validation_failed', msg, fields);
const need = (cond, status, code, msg) => { if (!cond) throw new HttpError(status, code, msg); };

/* Trim a string and cap its length. Anything that is not a string becomes ''. Control characters are removed, and so are
   invisible and text-direction characters, which could make one name look like another. */
const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '').trim().slice(0, max) : '');
/* Own keys only, so names like "constructor" or "__proto__" never match a lookup table. */
const has = (obj, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(obj, k);
/* People's names appear in emails we send, so they can't contain links or addresses. */
const LINKISH = /(https?:|www\.|:\/\/|@|\.(com|co|uk|net|org|io|xyz|link|ly|me|app|info|biz|ru|cn)\b)/i;
const id = (prefix) => prefix + '_' + crypto.randomBytes(12).toString('base64url');
const token = () => crypto.randomBytes(32).toString('base64url');            // 256 bits, sent to the user
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex'); // what we store instead of the token
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const CATS = {
  services: ['Hair', 'Nails', 'Lashes', 'Food', 'Photography', 'Other'],
  socs: ['Culture', 'Sport', 'Tech', 'Arts', 'Faith', 'Academic', 'Other']
};
/* Areas a business can pick, with a rough centre point (lat, lng). */
const AREAS = { 'City centre': [52.9540, -1.1550], 'Lenton': [52.9440, -1.1830], 'Radford': [52.9560, -1.1800], 'Beeston': [52.9260, -1.2150],
  'West Bridgford': [52.9300, -1.1300], 'Sneinton': [52.9530, -1.1300], 'Online': null };
const km = (a, b) => { const r = x => x * Math.PI / 180, dLat = r(b[0] - a[0]), dLng = r(b[1] - a[1]); const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLng / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
/* A location from the query string, only if it is a real coordinate. */
const coord = (q) => { const lat = Number(q.lat), lng = Number(q.lng); return (q.lat !== undefined && q.lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) ? [lat, lng] : null; };
const int = (v, def, lo, hi) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; };
const iso = (d) => (d instanceof Date ? d.toISOString() : d ? new Date(d).toISOString() : null);

module.exports = { HttpError, bad, need, str, has, LINKISH, id, token, sha256, EMAIL_RE, CATS, AREAS, km, coord, int, iso };
