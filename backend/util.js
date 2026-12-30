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
const AREAS = {
  "City centre": [52.954, -1.155], "Arboretum": [52.962, -1.156], "Arnold": [53.005, -1.127], "Aspley": [52.97, -1.195], "Basford": [52.978, -1.172],
  "Beeston": [52.926, -1.215], "Bestwood": [52.996, -1.164], "Bilborough": [52.965, -1.224], "Bingham": [52.952, -0.953], "Bramcote": [52.938, -1.242],
  "Bulwell": [53.0, -1.196], "Carlton": [52.967, -1.089], "Carrington": [52.974, -1.152], "Chilwell": [52.918, -1.233], "Clifton": [52.907, -1.187],
  "Dunkirk": [52.939, -1.179], "Forest Fields": [52.968, -1.166], "Gedling": [52.975, -1.08], "Hucknall": [53.038, -1.204], "Hyson Green": [52.964, -1.171],
  "Lace Market": [52.9515, -1.1435], "Lenton": [52.944, -1.183], "Long Eaton": [52.898, -1.271], "Mapperley": [52.984, -1.123], "Netherfield": [52.961, -1.068],
  "Radcliffe on Trent": [52.947, -1.04], "Radford": [52.956, -1.18], "Ruddington": [52.892, -1.15], "Sherwood": [52.981, -1.15], "Sneinton": [52.953, -1.13],
  "Southwell": [53.078, -0.955], "St Ann's": [52.961, -1.137], "Stapleford": [52.93, -1.274], "The Meadows": [52.94, -1.148], "The Park": [52.95, -1.163],
  "Toton": [52.909, -1.261], "West Bridgford": [52.93, -1.13], "Wilford": [52.927, -1.159], "Wollaton": [52.953, -1.219], "Elsewhere in Notts": null,
  "Online": null
};
const km = (a, b) => { const r = x => x * Math.PI / 180, dLat = r(b[0] - a[0]), dLng = r(b[1] - a[1]); const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLng / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
/* "24", "£24" or "5.5" -> "£24" / "£5.50". Anything that isn't a plain price gives null. */
const price = v => { const m = /^£?\s*(\d{1,4}(?:\.\d{1,2})?)$/.exec(str(v, 30)); return m ? '£' + (Number.isInteger(+m[1]) ? +m[1] : (+m[1]).toFixed(2)) : null; };
/* A location from the query string, only if it is a real coordinate. */
const coord = (q) => { const lat = Number(q.lat), lng = Number(q.lng); return (q.lat !== undefined && q.lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) ? [lat, lng] : null; };
const int = (v, def, lo, hi) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; };
const iso = (d) => (d instanceof Date ? d.toISOString() : d ? new Date(d).toISOString() : null);

module.exports = { HttpError, bad, need, str, has, LINKISH, id, token, sha256, EMAIL_RE, CATS, AREAS, km, price, coord, int, iso };
