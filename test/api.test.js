/* Backend tests: run with `npm test`. Uses an in-memory database and captures emails instead of sending them. */
process.env.PGLITE_DIR = 'memory';
process.env.QUIET_EMAIL = '1';
delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL; delete process.env.RESEND_API_KEY; delete process.env.BLOB_READ_WRITE_TOKEN;

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { handler } = require('../backend/app');
const { outbox } = require('../backend/email');
const { seed } = require('../backend/seed');
const db = require('../backend/db');

let base, server, ipN = 0;
test.before(async () => {
  await seed({ demo: false });
  server = http.createServer(handler);
  await new Promise(r => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  process.env.APP_URL = base;
});
test.after(async () => { server.close(); await db.close(); });

/* A tiny browser: keeps its own cookie and always sends our Origin. */
function client() {
  const ip = '10.0.0.' + (++ipN);
  const c = { cookie: '' };
  c.req = async (method, path, body, extra) => {
    const headers = Object.assign({ Origin: base, 'x-real-ip': ip }, c.cookie ? { Cookie: c.cookie } : {}, (extra && extra.headers) || {});
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + '/api/v1' + path, { method, headers, body: payload, redirect: 'manual' });
    const sc = res.headers.get('set-cookie');
    if (sc) { const v = sc.split(';')[0]; c.cookie = v.endsWith('=') ? '' : v; c.lastSetCookie = sc; }
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch (_) {}
    return { status: res.status, body: json, headers: res.headers };
  };
  c.get = p => c.req('GET', p);
  c.post = (p, b, x) => c.req('POST', p, b === undefined ? {} : b, x);
  return c;
}
const lastMail = (to, re) => [...outbox].reverse().find(m => m.to === to && (!re || re.test(m.subject)));
const linkToken = m => /#token=([A-Za-z0-9_-]+)/.exec(m.text)[1];
let emailN = 0;
const freshEmail = () => `person${++emailN}_${Date.now()}@example.com`;

async function newUser(type, name) {
  const c = client(), email = freshEmail();
  const r = await c.post('/auth/signup', { name: name || 'Test Person', email, password: 'correct horse 1', type: type || 'student' });
  assert.equal(r.status, 202);
  const v = await c.post('/auth/verify', { token: linkToken(lastMail(email, /Confirm/)) });
  assert.equal(v.status, 200);
  c.user = v.body.user; c.email = email;
  return c;
}

/* ---------------- sign up, confirm, log in ---------------- */
test('sign up needs the email confirmed before you can log in', async () => {
  const c = client(), email = freshEmail();
  const s = await c.post('/auth/signup', { name: 'Ada', email, password: 'password123' });
  assert.equal(s.status, 202);
  assert.deepEqual(s.body, { pending: true, email });
  assert.equal(c.cookie, '', 'no session before the email is confirmed');
  const l = await c.post('/auth/login', { email, password: 'password123' });
  assert.equal(l.status, 403);
  assert.equal(l.body.error.code, 'email_unverified');
  const mail = lastMail(email, /Confirm/);
  assert.ok(mail, 'a confirmation email was sent');
  assert.match(mail.text, /\/verify\.html#token=/);
  const v = await c.post('/auth/verify', { token: linkToken(mail) });
  assert.equal(v.status, 200);
  assert.equal(v.body.user.email, email);
  assert.match(c.lastSetCookie, /HttpOnly/);
  assert.match(c.lastSetCookie, /SameSite=Lax/);
  const me = await c.get('/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.name, 'Ada');
  assert.equal(me.body.user.password_hash, undefined);
});

test('a confirmation link works only once, and a made-up one never works', async () => {
  const c = client(), email = freshEmail();
  await c.post('/auth/signup', { name: 'Bo', email, password: 'password123' });
  const tok = linkToken(lastMail(email, /Confirm/));
  assert.equal((await c.post('/auth/verify', { token: tok })).status, 200);
  const again = await client().post('/auth/verify', { token: tok });
  assert.equal(again.status, 400);
  assert.equal(again.body.error.code, 'invalid_token');
  assert.equal((await client().post('/auth/verify', { token: 'x'.repeat(43) })).status, 400);
  assert.equal((await client().post('/auth/verify', { token: 12345 })).status, 400);
});

test('signing up with an email that already has an account looks the same, and emails the owner', async () => {
  const u = await newUser();
  const c = client();
  const r = await c.post('/auth/signup', { name: 'Someone', email: u.email, password: 'another pass' });
  assert.equal(r.status, 202);
  assert.deepEqual(r.body, { pending: true, email: u.email });
  assert.ok(lastMail(u.email, /already have an account/));
  /* the original password still works, the new one does not */
  assert.equal((await client().post('/auth/login', { email: u.email, password: 'another pass' })).status, 401);
  assert.equal((await client().post('/auth/login', { email: u.email, password: 'correct horse 1' })).status, 200);
});

test('someone who signs up with your address first cannot keep a password on your account', async () => {
  const email = freshEmail();
  await client().post('/auth/signup', { name: 'Attacker', email, password: 'attacker-pass' });
  await client().post('/auth/signup', { name: 'Owner', email, password: 'owner-pass-1' });
  const ownersLink = linkToken(lastMail(email, /Confirm/));
  const c = client();
  assert.equal((await c.post('/auth/verify', { token: ownersLink })).status, 200);
  assert.equal((await client().post('/auth/login', { email, password: 'attacker-pass' })).status, 401);
  assert.equal((await client().post('/auth/login', { email, password: 'owner-pass-1' })).status, 200);
});

test('wrong password and unknown email get the same answer', async () => {
  const u = await newUser();
  const a = await client().post('/auth/login', { email: u.email, password: 'wrong password' });
  const b = await client().post('/auth/login', { email: 'nobody_' + freshEmail(), password: 'wrong password' });
  assert.equal(a.status, 401); assert.equal(b.status, 401);
  assert.deepEqual(a.body, b.body);
});

test('sign up checks its input', async () => {
  const c = client();
  assert.equal((await c.post('/auth/signup', { name: 'X', email: 'not-an-email', password: 'password123' })).status, 400);
  assert.equal((await c.post('/auth/signup', { name: 'X', email: freshEmail(), password: 'short' })).status, 400);
  assert.equal((await c.post('/auth/signup', { name: 'X', email: freshEmail(), password: 'x'.repeat(129) })).status, 400);
  assert.equal((await c.post('/auth/signup', { name: '', email: freshEmail(), password: 'password123' })).status, 400);
  assert.equal((await c.post('/auth/signup', { name: ['x'], email: { a: 1 }, password: 12345678 })).status, 400);
});

test('too many wrong passwords for one email are blocked', async () => {
  const u = await newUser();
  let last;
  for (let i = 0; i < 10; i++) last = await client().post('/auth/login', { email: u.email, password: 'wrong ' + i });
  assert.equal(last.status, 429);
  assert.equal(last.body.error.code, 'rate_limited');
});

test('logging out ends the session on the server', async () => {
  const u = await newUser();
  const saved = u.cookie;
  assert.equal((await u.post('/auth/logout')).status, 204);
  const other = client(); other.cookie = saved;
  assert.equal((await other.get('/auth/me')).status, 401);
});

/* ---------------- password reset ---------------- */
test('forgot password answers the same whether or not the email has an account', async () => {
  const before = outbox.length;
  const r = await client().post('/auth/forgot', { email: 'nobody_' + freshEmail() });
  assert.equal(r.status, 204);
  await new Promise(r2 => setTimeout(r2, 50));
  assert.equal(outbox.length, before, 'no email for an unknown address');
  const u = await newUser();
  assert.equal((await client().post('/auth/forgot', { email: u.email })).status, 204);
  await new Promise(r2 => setTimeout(r2, 50));
  assert.ok(lastMail(u.email, /Reset/));
});

test('a reset link sets a new password, logs out other devices and works only once', async () => {
  const u = await newUser();
  const oldCookie = u.cookie;
  await client().post('/auth/forgot', { email: u.email });
  await new Promise(r => setTimeout(r, 50));
  const tok = linkToken(lastMail(u.email, /Reset/));
  const c = client();
  assert.equal((await c.post('/auth/reset', { token: tok, password: 'short' })).status, 400, 'checks the password first');
  const r = await c.post('/auth/reset', { token: tok, password: 'brand new pass' });
  assert.equal(r.status, 200);
  assert.equal((await c.get('/auth/me')).status, 200, 'logged in on this device');
  const old = client(); old.cookie = oldCookie;
  assert.equal((await old.get('/auth/me')).status, 401, 'old sessions are gone');
  assert.equal((await client().post('/auth/login', { email: u.email, password: 'correct horse 1' })).status, 401);
  assert.equal((await client().post('/auth/login', { email: u.email, password: 'brand new pass' })).status, 200);
  assert.equal((await client().post('/auth/reset', { token: tok, password: 'third pass 123' })).status, 400, 'link used up');
  await new Promise(r2 => setTimeout(r2, 50));
  assert.ok(lastMail(u.email, /was changed/));
});

test('asking for a second reset link cancels the first', async () => {
  const u = await newUser();
  await client().post('/auth/forgot', { email: u.email });
  await new Promise(r => setTimeout(r, 50));
  const first = linkToken(lastMail(u.email, /Reset/));
  await client().post('/auth/forgot', { email: u.email });
  await new Promise(r => setTimeout(r, 50));
  const second = linkToken(lastMail(u.email, /Reset/));
  assert.notEqual(first, second);
  assert.equal((await client().post('/auth/reset', { token: first, password: 'new pass 1234' })).status, 400);
  assert.equal((await client().post('/auth/reset', { token: second, password: 'new pass 1234' })).status, 200);
});

/* ---------------- request safety ---------------- */
test('changes from other websites are refused', async () => {
  const r1 = await client().req('POST', '/auth/login', { email: 'a@b.co', password: 'x' }, { headers: { Origin: 'https://evil.example' } });
  assert.equal(r1.status, 403);
  const res = await fetch(base + '/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 403, 'no Origin header');
});

test('only JSON is accepted, and big bodies are refused', async () => {
  const res = await fetch(base + '/api/v1/auth/login', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=a&password=b' });
  assert.equal(res.status, 415);
  const big = await client().post('/auth/login', { email: 'a@b.co', password: 'x'.repeat(70000) });
  assert.equal(big.status, 413);
  const badJson = await fetch(base + '/api/v1/auth/login', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: '{nope' });
  assert.equal(badJson.status, 400);
});

test('API replies carry security headers and are never cached', async () => {
  const r = await client().get('/meta');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  const nf = await client().get('/nope');
  assert.equal(nf.status, 404);
});

test('search text is treated as text, not as database code', async () => {
  const r = await client().get("/listings?kind=services&q=" + encodeURIComponent("'; drop table users; --") + "&category=" + encodeURIComponent("Hair' or '1'='1"));
  assert.equal(r.status, 200);
  assert.equal(r.body.items.length, 0);
  assert.equal((await client().get('/meta')).status, 200);
  assert.ok((await db.one('select count(*)::int as c from users')).c > 0);
});

/* ---------------- permissions ---------------- */
async function businessWithListing() {
  const biz = await newUser('business', 'Biz Owner');
  const r = await biz.post('/listings', { kind: 'services', name: 'Test Cuts', cat: 'Hair', sub: 'Barbers', desc: 'Cuts.', contact: '@test', area: 'Lenton', menu: [{ group: null, items: [{ name: 'Fade', price: '£20' }] }] });
  assert.equal(r.status, 201);
  biz.listing = r.body.listing;
  return biz;
}

test('only business accounts can add listings', async () => {
  const s = await newUser('student');
  const r = await s.post('/listings', { kind: 'services', name: 'X', cat: 'Hair', desc: 'x', contact: 'x', area: 'Lenton' });
  assert.equal(r.status, 403);
  assert.equal((await client().post('/listings', { kind: 'services' })).status, 401);
});

test('messages, appointments, reviews and late fees follow the rules', async () => {
  const biz = await businessWithListing();
  const lid = biz.listing.id;
  const stu = await newUser('student', 'Stu Dent');
  const nosy = await newUser('student', 'Nosy Parker');

  const open = await stu.post('/threads', { listingId: lid, text: 'Hi, are you free Friday?' });
  assert.equal(open.status, 201);
  const tid = open.body.thread.id;
  assert.equal((await biz.post('/threads', { listingId: lid, text: 'me' })).status, 400, 'cannot message your own listing');

  /* a stranger cannot see or touch the conversation */
  assert.equal((await nosy.get('/threads/' + tid)).status, 404);
  assert.equal((await nosy.post('/threads/' + tid + '/messages', { text: 'hi' })).status, 404);
  assert.equal((await nosy.post('/threads/' + tid + '/complete')).status, 404);

  /* the business sees it in its inbox and replies */
  const inbox = await biz.get('/threads?as=business');
  assert.equal(inbox.body.items.length, 1);
  assert.equal(inbox.body.items[0].unread, 1);
  assert.equal((await biz.post('/threads/' + tid + '/messages', { text: 'Yes, 3pm?' })).status, 201);
  assert.equal((await stu.get('/unread')).body.count, 1);
  assert.equal((await stu.get('/threads?as=business')).status, 403, 'students have no business inbox');

  /* reviews need a completed appointment, which only the business can mark */
  assert.equal((await stu.post('/listings/' + lid + '/reviews', { rating: 5, text: 'Great' })).status, 403);
  assert.equal((await stu.post('/threads/' + tid + '/complete')).status, 403);
  assert.equal((await biz.post('/threads/' + tid + '/complete')).status, 200);
  assert.equal((await stu.post('/listings/' + lid + '/reviews', { rating: 9, text: 'Great' })).status, 400);
  assert.equal((await stu.post('/listings/' + lid + '/reviews', { rating: 5, text: 'Great cut' })).status, 201);
  assert.equal((await stu.post('/listings/' + lid + '/reviews', { rating: 1, text: 'Again' })).status, 409);
  assert.equal((await nosy.post('/listings/' + lid + '/reviews', { rating: 1, text: 'Never went' })).status, 403);

  /* late fees: only the business adds them, and only that business can change them */
  assert.equal((await stu.post('/threads/' + tid + '/late-fee', { amount: 5 })).status, 403);
  assert.equal((await biz.post('/threads/' + tid + '/late-fee', { amount: 500 })).status, 400);
  const fee = await biz.post('/threads/' + tid + '/late-fee', { amount: 5, minutes: 12 });
  assert.equal(fee.status, 201);
  const other = await businessWithListing();
  assert.equal((await other.post('/late-fees/' + fee.body.lateFee.id, { status: 'waived' })).status, 404);
  assert.equal((await stu.post('/late-fees/' + fee.body.lateFee.id, { status: 'paid' })).status, 404);
  assert.equal((await biz.post('/late-fees/' + fee.body.lateFee.id, { status: 'paid' })).status, 200);

  /* profiles: a student's record is only visible to themselves and to businesses they messaged */
  const seenByBiz = await biz.get('/users/' + stu.user.id);
  assert.equal(seenByBiz.status, 200);
  assert.equal(seenByBiz.body.user.email, undefined, 'email is never shown to other people');
  assert.equal(seenByBiz.body.lateFees, undefined);
  assert.equal((await nosy.get('/users/' + stu.user.id)).status, 404);
  assert.equal((await other.get('/users/' + stu.user.id)).status, 404);
  const bizSeen = await nosy.get('/users/' + biz.user.id);
  assert.equal(bizSeen.status, 200);
  assert.equal(bizSeen.body.user.email, undefined);
  const mine = await stu.get('/me/profile');
  assert.equal(mine.body.user.email, stu.email);
  assert.equal(mine.body.stats.lateFees, 1);
  assert.equal(mine.body.stats.lateFeeDefaults, 0);

  /* dashboards */
  const bd = await biz.get('/me/dashboard');
  assert.equal(bd.body.role, 'business');
  assert.equal(bd.body.stats.reviewCount, 1);
  assert.equal(typeof bd.body.stats.avgResponseSeconds, 'number');
  const sd = await stu.get('/me/dashboard');
  assert.equal(sd.body.role, 'student');
  assert.equal(sd.body.stats.reviews, 1);

  /* the listing shows the new review */
  const lst = await client().get('/listings/' + lid);
  assert.equal(lst.body.listing.reviewCount, 1);
  assert.equal(lst.body.listing.rating, 5);
});

test('example listings cannot be messaged', async () => {
  const s = await newUser();
  const r = await s.post('/threads', { listingId: 'svc_fade-theory', text: 'hi' });
  assert.equal(r.status, 400);
});

/* ---------------- uploads ---------------- */
test('pictures are checked by their contents, re-encoded and stripped of location data', async () => {
  const sharp = require('sharp');
  const biz = await newUser('business');
  const fakePng = new FormData();
  fakePng.append('file', new Blob([Buffer.from('<script>alert(1)</script>')], { type: 'image/png' }), 'evil.png');
  fakePng.append('purpose', 'photo');
  assert.equal((await biz.req('POST', '/uploads', fakePng)).status, 415);

  const jpeg = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#ff4f8b' } })
    .jpeg().withExif({ IFD0: { Make: 'SecretPhone', Artist: 'Home address 1 Example St' } }).toBuffer();
  assert.ok((await sharp(jpeg).metadata()).exif, 'test picture has metadata');
  const fd = new FormData();
  fd.append('file', new Blob([jpeg], { type: 'image/jpeg' }), 'me.jpg');
  fd.append('purpose', 'avatar');
  const up = await biz.req('POST', '/uploads', fd);
  assert.equal(up.status, 201);
  assert.match(up.body.url, /^\/uploads\/up_[A-Za-z0-9_-]+\.webp$/);
  const fs = require('fs'), path = require('path');
  const stored = fs.readFileSync(path.join(require('../backend/storage').LOCAL_DIR, path.basename(up.body.url)));
  const meta = await sharp(stored).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.exif, undefined, 'metadata removed');
  assert.ok(!stored.includes(Buffer.from('SecretPhone')));

  /* someone else cannot attach your picture to their listing or profile */
  const other = await newUser('business');
  const r = await other.post('/listings', { kind: 'services', name: 'X', cat: 'Hair', desc: 'x', contact: 'x', area: 'Lenton', avatarId: up.body.id });
  assert.equal(r.status, 400);
  assert.equal((await other.post('/me/profile', { avatarId: up.body.id })).status, 400);
  assert.equal((await biz.post('/me/profile', { avatarId: up.body.id })).status, 200);
  assert.equal((await client().req('POST', '/uploads', fd)).status, 401);
});

/* ---------------- public reads ---------------- */
test('public pages work without logging in', async () => {
  const c = client();
  assert.equal((await c.get('/meta')).body.counts.services >= 14, true);
  const list = await c.get('/listings?kind=services&category=Hair&sort=top&lat=52.95&lng=-1.18');
  assert.equal(list.status, 200);
  assert.ok(list.body.items.length > 0);
  assert.ok(list.body.items.every(i => i.cat === 'Hair'));
  assert.ok(list.body.items.some(i => typeof i.distanceKm === 'number'));
  assert.ok(list.body.facets.subs);
  const rec = await c.get('/recommended?area=Lenton&limit=3');
  assert.equal(rec.body.basis, 'area'); assert.equal(rec.body.items.length, 3);
  const promo = await c.get('/promoted?fill=true');
  assert.ok(promo.body.items.length > 0 && promo.body.items.every(i => i.promoted));
  const d = await c.get('/listings/svc_fade-theory');
  assert.equal(d.body.listing.name, 'Fade Theory');
  const rv = await c.get('/listings/svc_fade-theory/reviews');
  assert.equal(rv.body.viewer.reason, 'login');
  assert.equal((await c.get('/listings/does-not-exist')).status, 404);
  assert.equal((await c.get('/auth/me')).status, 401);
  assert.equal((await c.get('/listings?kind=bogus')).status, 400);
});

test('works behind the Vercel rewrite (/api/index?__path=...)', async () => {
  const r = await fetch(base + '/api/index?__path=listings&kind=socs&limit=2');
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.items.length, 2);
  assert.ok(j.items.every(i => i.kind === 'socs'));
  const d = await fetch(base + '/api/index?__path=listings/svc_fade-theory/reviews');
  assert.equal(d.status, 200);
  assert.equal((await fetch(base + '/api/index?__path=../../etc/passwd')).status, 404);
});

test('read receipts and typing are shared only between the two people in a chat', async () => {
  const biz = await businessWithListing();
  const stu = await newUser('student');
  const nosy = await newUser('student');
  const tid = (await stu.post('/threads', { listingId: biz.listing.id, text: 'Hello?' })).body.thread.id;

  let s = await stu.get('/threads/' + tid + '/messages');
  assert.equal(s.body.otherReadAt, null, 'not read yet');
  assert.equal(s.body.otherTyping, false);

  assert.equal((await biz.post('/threads/' + tid + '/read')).status, 204);
  s = await stu.get('/threads/' + tid + '/messages');
  assert.ok(Date.parse(s.body.otherReadAt) >= Date.parse(s.body.items[0].createdAt), 'business has read it');

  assert.equal((await biz.post('/threads/' + tid + '/typing')).status, 204);
  assert.equal((await stu.get('/threads/' + tid + '/messages')).body.otherTyping, true);
  assert.equal((await biz.get('/threads/' + tid + '/messages')).body.otherTyping, false, 'you never see yourself typing');
  await biz.post('/threads/' + tid + '/messages', { text: 'Yes!' });
  assert.equal((await stu.get('/threads/' + tid + '/messages')).body.otherTyping, false, 'sending stops typing');

  assert.equal((await nosy.post('/threads/' + tid + '/typing')).status, 404);
  assert.equal((await nosy.get('/threads/' + tid + '/messages')).status, 404);
});
