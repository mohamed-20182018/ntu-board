/* Bot check for sign-up and "forgot password", using Cloudflare Turnstile (free, no puzzles for most people).
   Turned on by setting TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY in Vercel. Without them the check is skipped
   (local development and tests), and the stricter rate limits still apply. */
const { HttpError } = require('./util');

const enabled = () => !!(process.env.TURNSTILE_SECRET_KEY && process.env.TURNSTILE_SITE_KEY);
const siteKey = () => (enabled() ? process.env.TURNSTILE_SITE_KEY : null);

async function checkHuman(tokenValue, ip) {
  if (!enabled()) return;
  const fail = () => new HttpError(400, 'bot_check_failed', 'Please complete the “I’m human” check and try again.');
  if (typeof tokenValue !== 'string' || !tokenValue || tokenValue.length > 2048) throw fail();
  const body = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: tokenValue });
  if (ip && ip !== 'unknown') body.set('remoteip', ip);
  let r;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(5000) });
    r = await res.json();
  } catch (e) {
    console.error('[human] Turnstile check could not be reached:', e.message);
    throw new HttpError(503, 'unavailable', 'We couldn’t check that just now. Try again in a moment.');
  }
  if (!r || r.success !== true) throw fail();
}

module.exports = { checkHuman, siteKey, enabled };
