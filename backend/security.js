/* Passwords, sessions and rate limits. */
const { hash, verify } = require('@node-rs/argon2');
const db = require('./db');
const { HttpError, token, sha256 } = require('./util');
const { cookies, sessionCookie, COOKIE } = require('./http');

/* argon2id with the library defaults (memory 19 MiB, 2 passes): the OWASP minimum. */
const hashPassword = pw => hash(pw);
/* A real hash of a random string, used when the email is unknown so a failed login takes the same time either way. */
let dummyHash = null;
async function checkPassword(stored, pw) {
  if (!stored) { dummyHash = dummyHash || await hash(token()); await verify(dummyHash, pw).catch(() => false); return false; }
  try { return await verify(stored, pw); } catch (_) { return false; }
}
function validPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Use a password of at least 8 characters.';
  if (pw.length > 128) return 'Use a password of at most 128 characters.';
  return null;
}

/* ---------- sessions ---------- */
const SESSION_DAYS = 30;
async function createSession(userId) {
  const t = token();
  await db.q("insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(days => $3))", [sha256(t), userId, SESSION_DAYS]);
  return sessionCookie(t, SESSION_DAYS * 86400);
}
const clearCookie = () => sessionCookie('', 0);
async function sessionUser(req) {
  const t = cookies(req)[COOKIE()];
  if (!t || t.length > 100) return null;
  return db.one(`select u.* from sessions s join users u on u.id = s.user_id
                 where s.token_hash = $1 and s.expires_at > now() and u.email_verified_at is not null`, [sha256(t)]);
}
async function endSession(req) {
  const t = cookies(req)[COOKIE()];
  if (t) await db.q('delete from sessions where token_hash = $1', [sha256(t)]);
}
const endAllSessions = userId => db.q('delete from sessions where user_id = $1', [userId]);

/* ---------- rate limits ----------
   Fixed windows kept in the database, so they work across serverless instances.
   The key is hashed: no emails or IP addresses are stored. */
async function limit(key, max, windowSec, message) {
  const row = await db.one(`insert into rate_limits (key, window_start, count) values ($1, now(), 1)
    on conflict (key) do update set
      count = case when rate_limits.window_start < now() - make_interval(secs => $2) then 1 else rate_limits.count + 1 end,
      window_start = case when rate_limits.window_start < now() - make_interval(secs => $2) then now() else rate_limits.window_start end
    returning count`, [sha256(key), windowSec]);
  if (row && row.count > max) throw new HttpError(429, 'rate_limited', message || 'Too many tries. Wait a few minutes and try again.');
}
/* Occasionally clear out old rows so the tables stay small. */
async function sweep() {
  if (Math.random() > 0.02) return;
  await db.q("delete from rate_limits where window_start < now() - interval '1 day'");
  await db.q('delete from sessions where expires_at < now()');
  await db.q("delete from auth_tokens where expires_at < now() - interval '1 day'");
  /* Accounts nobody confirmed within a week are removed, so an address can't be held by someone who doesn't own it. */
  await db.q("delete from users where email_verified_at is null and created_at < now() - interval '7 days'");
}

module.exports = { hashPassword, checkPassword, validPassword, createSession, clearCookie, sessionUser, endSession, endAllSessions, limit, sweep };
