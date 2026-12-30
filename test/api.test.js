/* Backend tests: run with `npm test`. Uses an in-memory database and captures emails instead of sending them. */
process.env.PGLITE_DIR = 'memory';
process.env.QUIET_EMAIL = '1';
process.env.QUIET_AUDIT = '1';
delete process.env.APP_DATABASE_URL; delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL; delete process.env.RESEND_API_KEY; delete process.env.BLOB_READ_WRITE_TOKEN;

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
  const s = await c.post('/auth/signup', { name: 'Ada', email, password: 'lantern otter 9' });
  assert.equal(s.status, 202);
  assert.deepEqual(s.body, { pending: true, email });
  assert.equal(c.cookie, '', 'no session before the email is confirmed');
  const l = await c.post('/auth/login', { email, password: 'lantern otter 9' });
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
  await c.post('/auth/signup', { name: 'Bo', email, password: 'lantern otter 9' });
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
  assert.equal((await c.post('/auth/signup', { name: 'X', email: 'not-an-email', password: 'lantern otter 9' })).status, 400);
  assert.equal((await c.post('/auth/signup', { name: 'X', email: freshEmail(), password: 'short' })).status, 400);
  assert.equal((await c.post('/auth/signup', { name: 'X', email: freshEmail(), password: 'x'.repeat(129) })).status, 400);
  assert.equal((await c.post('/auth/signup', { name: '', email: freshEmail(), password: 'lantern otter 9' })).status, 400);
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

/* ---------------- audit fixes ---------------- */
test('common passwords, passwords equal to the email, and names with links are refused', async () => {
  const c = client();
  const r1 = await c.post('/auth/signup', { name: 'Jo', email: freshEmail(), password: 'password123' });
  assert.equal(r1.status, 400); assert.match(r1.body.error.message, /too common/);
  const em = freshEmail();
  assert.equal((await c.post('/auth/signup', { name: 'Jo', email: em, password: em })).status, 400);
  const r3 = await c.post('/auth/signup', { name: 'Click www.evil.example', email: freshEmail(), password: 'blue horse 77' });
  assert.equal(r3.status, 400); assert.match(r3.body.error.message, /without links/);
  const u = await newUser();
  assert.equal((await u.post('/me/profile', { name: 'see bit.ly/abc' })).status, 400);
  const inv = await u.post('/me/profile', { name: 'Ad‮min​' });
  assert.equal(inv.status, 200); assert.equal(inv.body.user.name, 'Admin', 'invisible characters are removed');
});

test('lookup names like "constructor" are treated as unknown, not crashes', async () => {
  assert.equal((await client().get('/listings?kind=constructor')).status, 400);
  assert.equal((await client().get('/listings?kind=__proto__')).status, 400);
  assert.equal((await client().get('/recommended?area=constructor')).body.basis, 'rating');
  const biz = await newUser('business');
  assert.equal((await biz.post('/listings', { kind: 'constructor', name: 'x', cat: 'x', desc: 'x', contact: 'x' })).status, 400);
});

test('the bot check is enforced on sign-up and forgot password when switched on', async () => {
  const realFetch = global.fetch;
  process.env.TURNSTILE_SITE_KEY = 'site-key'; process.env.TURNSTILE_SECRET_KEY = 'secret';
  const seen = [];
  global.fetch = async (url, opts) => {
    if (String(url).startsWith('https://challenges.cloudflare.com/')) { seen.push(String(opts.body)); return { json: async () => ({ success: new URLSearchParams(String(opts.body)).get('response') === 'good-token' }) }; }
    return realFetch(url, opts);
  };
  try {
    assert.equal((await client().get('/auth/config')).body.turnstileSiteKey, 'site-key');
    const em = freshEmail();
    const noToken = await client().post('/auth/signup', { name: 'Bot', email: em, password: 'blue horse 77' });
    assert.equal(noToken.status, 400); assert.equal(noToken.body.error.code, 'bot_check_failed');
    assert.equal((await client().post('/auth/signup', { name: 'Bot', email: em, password: 'blue horse 77', turnstileToken: 'bad' })).status, 400);
    assert.equal((await client().post('/auth/signup', { name: 'Human', email: em, password: 'blue horse 77', turnstileToken: 'good-token' })).status, 202);
    assert.equal((await client().post('/auth/forgot', { email: em })).status, 400);
    assert.equal((await client().post('/auth/forgot', { email: em, turnstileToken: 'good-token' })).status, 204);
    assert.ok(seen.every(b => b.includes('secret=secret')), 'secret goes to Cloudflare only');
  } finally {
    global.fetch = realFetch; delete process.env.TURNSTILE_SITE_KEY; delete process.env.TURNSTILE_SECRET_KEY;
  }
  assert.equal((await client().get('/auth/config')).body.turnstileSiteKey, null);
});

test('download my data has my things and nobody else’s private data', async () => {
  const biz = await businessWithListing();
  const stu = await newUser('student', 'Exporter');
  const tid = (await stu.post('/threads', { listingId: biz.listing.id, text: 'Export me' })).body.thread.id;
  const r = await stu.get('/me/export');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /attachment/);
  assert.equal(r.body.account.email, stu.email);
  assert.equal(r.body.account.password_hash, undefined);
  assert.ok(!JSON.stringify(r.body).includes('argon2'), 'no password hash anywhere');
  assert.equal(r.body.conversations[0].id, tid);
  assert.equal(r.body.conversations[0].messages[0].text, 'Export me');
  assert.ok(!JSON.stringify(r.body).includes(biz.email), 'the business’s email is not included');
  assert.equal((await client().get('/me/export')).status, 401);
});

test('deleting an account needs the password and removes everything', async () => {
  const sharp = require('sharp');
  const biz = await businessWithListing();
  const stu = await newUser('student', 'Leaving Soon');
  const tid = (await stu.post('/threads', { listingId: biz.listing.id, text: 'Bye' })).body.thread.id;
  await biz.post('/threads/' + tid + '/complete');
  await stu.post('/listings/' + biz.listing.id + '/reviews', { rating: 4, text: 'Good' });
  const fd = new FormData();
  fd.append('file', new Blob([await sharp({ create: { width: 64, height: 64, channels: 3, background: '#000' } }).png().toBuffer()], { type: 'image/png' }), 'a.png');
  fd.append('purpose', 'avatar');
  const up = (await stu.req('POST', '/uploads', fd)).body;
  const fs = require('fs'), path = require('path'), file = path.join(require('../backend/storage').LOCAL_DIR, path.basename(up.url));
  assert.ok(fs.existsSync(file));

  assert.equal((await stu.post('/me/delete', { password: 'wrong one' })).status, 403);
  const saved = stu.cookie;
  const d = await stu.post('/me/delete', { password: 'correct horse 1' });
  assert.equal(d.status, 204);
  const again = client(); again.cookie = saved;
  assert.equal((await again.get('/auth/me')).status, 401, 'session gone');
  assert.equal((await client().post('/auth/login', { email: stu.email, password: 'correct horse 1' })).status, 401, 'account gone');
  assert.equal((await db.one('select count(*)::int as c from threads where id = $1', [tid])).c, 0, 'conversations gone');
  assert.equal((await db.one('select count(*)::int as c from uploads where owner_id = $1', [stu.user.id])).c, 0);
  await new Promise(r => setTimeout(r, 100));
  assert.ok(!fs.existsSync(file), 'picture file deleted');
  const rv = (await client().get('/listings/' + biz.listing.id + '/reviews')).body.items;
  assert.equal(rv[0].author, 'Former member', 'review stays but without the name');
  assert.ok(lastMail(stu.email, /deleted/));
});

test('reports are emailed to the site owner when ADMIN_EMAIL is set', async () => {
  process.env.ADMIN_EMAIL = 'owner-alerts@example.com';
  try {
    const biz = await businessWithListing();
    const stu = await newUser();
    const tid = (await stu.post('/threads', { listingId: biz.listing.id, text: 'hi' })).body.thread.id;
    assert.equal((await biz.post('/threads/' + tid + '/report', { reason: 'Rude <b>messages</b>' })).status, 204);
    await new Promise(r => setTimeout(r, 50));
    const m = lastMail('owner-alerts@example.com', /reported/);
    assert.ok(m); assert.match(m.text, new RegExp(tid));
  } finally { delete process.env.ADMIN_EMAIL; }
});

test('example data with made-up reviews can never be added to a real database', async () => {
  process.env.DATABASE_URL = 'postgres://user:pass@db.example.neon.tech/x';
  try { await assert.rejects(seed(), /never added to a real database/); }
  finally { delete process.env.DATABASE_URL; }
});

test('another site cannot trigger the data download', async () => {
  const u = await newUser();
  const r = await u.req('GET', '/me/export', undefined, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(r.status, 403);
  assert.equal((await u.req('GET', '/me/export', undefined, { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
});

test('only admins can see the approval queue, and approving makes a listing public', async () => {
  process.env.LISTING_APPROVAL = '1';
  const adminUser = await newUser('student', 'Site Admin');
  process.env.ADMIN_EMAILS = 'someone-else@example.com, ' + adminUser.email.toUpperCase();
  try {
    const biz = await newUser('business', 'Pending Owner');
    const made = await biz.post('/listings', { kind: 'services', name: 'Waiting Cuts', cat: 'Hair', sub: 'Barbers', area: 'Lenton', desc: 'Fades.', contact: '@waiting', menu: [] });
    assert.equal(made.status, 201); assert.equal(made.body.listing.status, 'pending');
    const lid = made.body.listing.id;

    const stranger = await newUser();
    assert.equal((await stranger.get('/admin/queue')).status, 404, 'non-admins get a plain 404');
    assert.equal((await client().get('/admin/queue')).status, 404);
    assert.equal((await stranger.post('/admin/listings/' + lid, { status: 'live' })).status, 404);
    assert.equal((await stranger.get('/listings/' + lid)).status, 404, 'pending listings stay hidden from the public');
    assert.equal((await stranger.get('/auth/me')).body.user.admin, undefined);

    assert.equal((await adminUser.get('/auth/me')).body.user.admin, true);
    const q = await adminUser.get('/admin/queue');
    assert.equal(q.status, 200);
    assert.equal((await adminUser.get('/unread')).body.admin.listings, q.body.pending.length, 'the Admin tab number');
    assert.equal((await stranger.get('/unread')).body.admin, undefined);
    const row = q.body.pending.find(x => x.id === lid);
    assert.ok(row); assert.equal(row.owner.email, biz.email);
    assert.equal((await adminUser.get('/listings/' + lid)).status, 200, 'admins can preview pending listings');

    assert.equal((await adminUser.post('/admin/listings/' + lid, { status: 'nonsense' })).status, 400);
    assert.equal((await adminUser.post('/admin/listings/' + lid, { status: 'live' })).status, 200);
    assert.equal((await stranger.get('/listings/' + lid)).status, 200, 'approved listings are public');
    assert.equal((await adminUser.post('/admin/listings/' + lid, { status: 'removed', reason: 'Test' })).status, 200);
    assert.equal((await stranger.get('/listings/' + lid)).status, 404);
  } finally { delete process.env.LISTING_APPROVAL; delete process.env.ADMIN_EMAILS; }
});

test('rankings: this week counts only recent reviews, all time uses a weighted rating, both filter by category', async () => {
  const c = client();
  const all = await c.get('/rankings?period=all');
  assert.equal(all.status, 200); assert.equal(all.body.period, 'all');
  assert.ok(all.body.items.length > 0);
  all.body.items.forEach((x, i) => { assert.equal(x.rank, i + 1); assert.equal(x.kind, 'services'); assert.ok(x.reviewCount > 0); });
  const week = await c.get('/rankings?period=week');
  assert.equal(week.status, 200);
  assert.ok(week.body.items.length > 0, 'example reviews from 2 days ago count this week');
  week.body.items.forEach((x, i) => { assert.ok(x.weekReviews > 0); if (i) assert.ok(week.body.items[i - 1].weekReviews >= x.weekReviews); });
  const hair = await c.get('/rankings?period=all&category=Hair');
  assert.ok(hair.body.items.length > 0 && hair.body.items.every(x => x.cat === 'Hair'));
  assert.equal((await c.get('/rankings?period=nonsense')).body.period, 'week');
});

test('admins can add and remove the example businesses on a real database; nobody else can', async () => {
  const { seed } = require('../backend/seed');
  const adminUser = await newUser('student', 'Examples Admin');
  process.env.ADMIN_EMAILS = adminUser.email;
  try {
    assert.equal((await (await newUser()).post('/admin/examples', { action: 'add' })).status, 404);
    const before = (await adminUser.get('/admin/examples')).body.count;
    assert.ok(before > 0, 'the test database starts with examples');
    const rm = await adminUser.post('/admin/examples', { action: 'remove' });
    assert.equal(rm.status, 200); assert.equal(rm.body.count, 0);
    assert.equal((await client().get('/listings/svc_fade-theory')).status, 404);
    process.env.DATABASE_URL = 'postgres://pretend-real/db';
    try { await assert.rejects(() => seed(), /never added to a real database/); } finally { delete process.env.DATABASE_URL; }
    const add = await adminUser.post('/admin/examples', { action: 'add' });
    assert.equal(add.status, 200); assert.equal(add.body.count, before);
    const l = (await client().get('/listings/svc_fade-theory')).body.listing;
    assert.equal(l.example, true); assert.ok(l.photos.length && l.avatar);
    assert.equal((await adminUser.post('/admin/examples', { action: 'nope' })).status, 400);
  } finally { delete process.env.ADMIN_EMAILS; }
});

/* ---------------- front-end rules checked here too ---------------- */
/* Loads js/ui-core.js and the Discover card from js/ui-browse.js without a browser. */
function frontEnd() {
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
  const browse = read('ui-browse.js');
  const fn = n => { const s = browse.indexOf('function ' + n + '('); assert.ok(s >= 0, n + ' exists'); return browse.slice(s, browse.indexOf('\n}', s) + 2); };
  const ctx = vm.createContext({ console, localStorage: { getItem: () => null } });
  vm.runInContext(read('ui-core.js') + '\nconst headFor=()=>({bg:"",icon:""});const bizUrl=id=>id;\n' + fn('cardHTML') + '\nglobalThis.out={AREAS,cardHTML,pics};', ctx);
  return ctx.out;
}

test('a listing with only a cover picture shows it on its card', () => {
  const { cardHTML, pics } = frontEnd();
  const it = { id: 'a', kind: 'services', name: 'Fadez', cat: 'Hair', desc: 'x', contact: '@x', meta: [], photos: [], banner: 'https://pics.test/cover.webp', rating: null, reviewCount: 0 };
  assert.match(cardHTML(it), /<img src="https:\/\/pics\.test\/cover\.webp"/);
  assert.match(cardHTML(Object.assign({}, it, { banner: null, photos: ['p1.webp'] })), /<img src="p1\.webp"/);
  assert.equal(pics(Object.assign({}, it, { photos: [it.banner, 'p2.webp'] })).length, 2, 'the same picture is not repeated');
  assert.doesNotMatch(cardHTML(Object.assign({}, it, { banner: null })), /has-photo/);
});

test('the area list is the same in the form, the backend and the demo', () => {
  const { AREAS } = require('../backend/util'), names = Object.keys(AREAS);
  assert.deepEqual([...frontEnd().AREAS], names);
  assert.ok(names.length > 30);
  for (const [k, at] of Object.entries(AREAS)) if (at) assert.ok(at[0] > 52.7 && at[0] < 53.3 && at[1] > -1.5 && at[1] < -0.7, k + ' is near Nottingham');
  const mock = require('fs').readFileSync(require('path').join(__dirname, '../js/mock-backend.js'), 'utf8');
  const sb = require('fs').readFileSync(require('path').join(__dirname, '../js/api.js'), 'utf8');
  for (const k of names) { assert.ok(mock.includes(JSON.stringify(k)), k + ' in mock'); assert.ok(sb.includes(JSON.stringify(k)), k + ' in api.js'); }
});

test('price list items need a real price, and highlights are saved', async () => {
  const biz = await newUser('business');
  const base = { kind: 'services', name: 'Priced', cat: 'Hair', desc: 'x', contact: '@x', area: 'Sherwood' };
  const menu = price => [{ group: null, items: [{ name: 'Fade', price }] }];
  for (const p of ['', 'ask me', '£10 or so', '-5']) assert.equal((await biz.post('/listings', Object.assign({}, base, { menu: menu(p) }))).status, 400, 'refused: ' + p);
  const r = await biz.post('/listings', Object.assign({}, base, { menu: menu('5.5'), policy: 'Be on time',
    sections: [{ title: 'Deposit', items: ['£5 to book', ''] }, { title: 'Empty', items: [] }, { title: '', items: ['x'] }, null] }));
  assert.equal(r.status, 201);
  assert.equal(r.body.listing.menu[0].items[0].price, '£5.50');
  assert.equal(r.body.listing.from, 'From £5.50');
  assert.equal(r.body.listing.policy, 'Be on time');
  assert.deepEqual(r.body.listing.sections, [{ title: 'Deposit', items: ['£5 to book'] }]);
});

test('the admin review page gets the owner and everything on the listing; nobody else does', async () => {
  process.env.LISTING_APPROVAL = '1';
  const boss = await newUser('student', 'Review Admin');
  process.env.ADMIN_EMAILS = boss.email;
  try {
    const biz = await newUser('business', 'Review Owner');
    const lid = (await biz.post('/listings', { kind: 'services', name: 'To review', cat: 'Hair', desc: 'x', contact: '@x', area: 'Online', policy: 'Be nice' })).body.listing.id;
    const r = await boss.get('/admin/listings/' + lid);
    assert.equal(r.status, 200);
    assert.equal(r.body.listing.status, 'pending'); assert.equal(r.body.listing.policy, 'Be nice');
    assert.equal(r.body.listing.owner.email, biz.email); assert.ok(r.body.listing.createdAt);
    assert.equal((await biz.get('/admin/listings/' + lid)).status, 404);
    assert.equal((await client().get('/admin/listings/' + lid)).status, 404);
    assert.equal((await biz.get('/listings/' + lid)).body.listing.owner, undefined, 'emails stay on the admin route');
  } finally { delete process.env.LISTING_APPROVAL; delete process.env.ADMIN_EMAILS; }
});

test('admins can warn an owner, take a page down with a reason, and put it back', async () => {
  const boss = await newUser('student', 'Take Down Admin');
  process.env.ADMIN_EMAILS = boss.email;
  try {
    const biz = await newUser('business', 'Warned Owner'), other = await newUser('business', 'Other Owner'), anyone = client();
    const mk = async (c, name) => (await c.post('/listings', { kind: 'services', name, cat: 'Hair', desc: 'x', contact: '@x', area: 'Lenton' })).body.listing.id;
    const lid = await mk(biz, 'Zebra Fades');

    /* not for anyone else, the owner included */
    for (const c of [biz, other, anyone]) {
      assert.equal((await c.get('/admin/listings')).status, 404);
      assert.equal((await c.post('/admin/listings/' + lid + '/warn', { text: 'hi' })).status, 404);
      assert.equal((await c.post('/admin/listings/' + lid, { status: 'removed', reason: 'x' })).status, 404);
    }
    const found = (await boss.get('/admin/listings?status=live&q=zebra')).body;
    assert.deepEqual(found.items.map(x => x.id), [lid]); assert.equal(found.items[0].owner.email, biz.email);

    /* warning: the page stays up, the owner is told */
    assert.equal((await boss.post('/admin/listings/' + lid + '/warn', { text: '  ' })).status, 400);
    assert.equal((await boss.post('/admin/listings/' + lid + '/warn', { text: 'Please fix <b>your prices</b>' })).status, 201);
    assert.equal((await anyone.get('/listings/' + lid)).status, 200);
    const mail = lastMail(biz.email, /warning/i);
    assert.match(mail.text, /fix <b>your prices/); assert.ok(!mail.html.includes('<b>your prices'), 'escaped in the email');
    assert.equal((await biz.get('/auth/me')).body.user.notices, 1);
    assert.equal((await biz.get('/me/dashboard')).body.notices[0].text, 'Please fix <b>your prices</b>');
    assert.equal((await other.get('/me/dashboard')).body.notices.length, 0);
    assert.equal((await biz.post('/me/notices/seen')).status, 204);
    assert.equal((await biz.get('/auth/me')).body.user.notices, undefined);

    /* take down: needs a reason, hides the page, can be undone */
    assert.equal((await boss.post('/admin/listings/' + lid, { status: 'removed' })).status, 400);
    assert.equal((await anyone.get('/listings/' + lid)).status, 200, 'still up when no reason was given');
    assert.equal((await boss.post('/admin/listings/' + lid, { status: 'removed', reason: 'Fake business' })).status, 200);
    assert.equal((await anyone.get('/listings/' + lid)).status, 404);
    assert.ok(!(await anyone.get('/listings?kind=services&q=zebra')).body.items.length);
    assert.match(lastMail(biz.email, /taken down/i).text, /Fake business/);
    const n = (await biz.get('/me/dashboard')).body.notices;
    assert.equal(n[0].kind, 'takedown'); assert.equal(n[0].text, 'Fake business');
    assert.deepEqual((await boss.get('/admin/listings?status=removed&q=zebra')).body.items.map(x => x.id), [lid]);
    const rv = (await boss.get('/admin/listings/' + lid)).body.listing;
    assert.equal(rv.status, 'removed'); assert.deepEqual(rv.notices.map(x => x.kind), ['takedown', 'warning']);
    assert.equal((await boss.post('/admin/listings/' + lid, { status: 'live' })).status, 200);
    assert.equal((await anyone.get('/listings/' + lid)).status, 200);
    assert.ok(lastMail(biz.email, /back on the Board/i));
    assert.equal((await biz.get('/me/export')).body.noticesFromTheBoard.length, 3);

    /* examples have nobody to warn */
    assert.equal((await boss.post('/admin/listings/svc_fade-theory/warn', { text: 'x' })).status, 400);
  } finally { delete process.env.ADMIN_EMAILS; }
});

/* ---------------- editing listings, hiding pages, message emails ---------------- */
test('owners can edit: prices go live at once, new words wait for an admin, and only the version seen can be approved', async () => {
  const boss = await newUser('student', 'Edit Admin'), biz = await newUser('business', 'Edit Owner'), other = await newUser('business', 'Nosy'), anyone = client();
  process.env.ADMIN_EMAILS = boss.email; process.env.LISTING_APPROVAL = '1';
  try {
    const form = { kind: 'services', name: 'Edit Cuts', cat: 'Hair', sub: 'Barbers', desc: 'Fades', contact: '@edit', area: 'Lenton', meta: ['Evenings'], policy: 'Be on time',
      menu: [{ items: [{ name: 'Fade', price: '20' }, { name: 'Line up', price: '8' }] }], sections: [{ title: 'Deposit', items: ['£5 to book', 'Refunded'] }] };
    const lid = (await biz.post('/listings', form)).body.listing.id;
    const save = (ch, c) => (c || biz).post('/me/listings/' + lid, Object.assign({}, form, ch));
    const pub = async () => (await anyone.get('/listings/' + lid)).body.listing;
    const adm = async () => (await boss.get('/admin/listings/' + lid)).body.listing;

    /* only the owner */
    for (const c of [other, anyone, boss]) {
      const want = c === anyone ? 401 : 404;
      assert.equal((await c.get('/me/listings/' + lid)).status, want);
      assert.equal((await save({ name: 'Hacked' }, c)).status, want);
      assert.equal((await c.post('/me/listings/' + lid + '/hide')).status, want);
      assert.equal((await c.post('/me/listings/' + lid + '/show')).status, want);
    }

    /* while pending: edits just replace it, and an approval of the older version is refused */
    const seen = (await adm()).rev;
    assert.equal((await save({ desc: 'Fades and more' })).body.status, 'pending');
    assert.equal((await boss.post('/admin/listings/' + lid, { status: 'live', rev: seen })).status, 409);
    assert.equal((await anyone.get('/listings/' + lid)).status, 404);
    assert.equal((await biz.post('/me/listings/' + lid + '/show')).status, 400, 'an owner cannot approve their own listing');
    assert.equal((await boss.post('/admin/listings/' + lid, { status: 'live', rev: (await adm()).rev })).status, 200);
    assert.match(lastMail(biz.email, /live on the Board/).text, /approved/);
    form.desc = 'Fades and more';

    /* prices, area and removals: live straight away, nothing to approve */
    let r = await save({ area: 'Beeston', policy: '', sections: [{ title: 'Deposit', items: ['£5 to book'] }], menu: [{ items: [{ name: 'Fade', price: '25' }] }] });
    assert.deepEqual(r.body, { status: 'live', waiting: false });
    let p = await pub();
    assert.equal(p.menu[0].items[0].price, '£25'); assert.equal(p.menu[0].items.length, 1); assert.equal(p.area, 'Beeston'); assert.equal(p.policy, null);
    assert.equal((await boss.get('/unread')).body.admin.edits, 0);
    assert.equal((await save({ menu: [{ items: [{ name: 'Fade', price: 'free' }] }] })).status, 400);
    Object.assign(form, { area: 'Beeston', policy: '', sections: [], menu: [{ items: [{ name: 'Fade', price: '25' }] }] });
    await save({});

    /* every kind of new wording waits; a price changed in the same save doesn't */
    for (const ch of [{ name: 'Scam' }, { desc: 'Scam' }, { contact: '@scam' }, { sub: 'Scam' }, { cat: 'Nails' }, { meta: ['Scam'] }, { policy: 'Scam' }, { sections: [{ title: 'Scam', items: ['x'] }] },
      { menu: [{ items: [{ name: 'Scam', price: '1' }] }] }, { menu: [{ items: [{ name: 'Fade', price: '25' }, { name: 'Fade', price: '1' }] }] }, { menu: [{ group: 'Scam', items: [{ name: 'Fade', price: '25' }] }] }]) {
      const before = await pub();
      assert.equal((await save(ch)).body.waiting, true, JSON.stringify(ch));
      assert.deepEqual(await pub(), before, 'customers still see the old page: ' + JSON.stringify(ch));
    }
    await save({}); // back to what's live: nothing waiting
    assert.equal((await boss.get('/unread')).body.admin.edits, 0);
    await save({ name: 'New Name', menu: [{ items: [{ name: 'Fade', price: '30' }, { name: 'Beard', price: '10' }] }] });
    p = await pub();
    assert.equal(p.name, 'Edit Cuts'); assert.deepEqual(p.menu[0].items, [{ name: 'Fade', price: '£30' }]);
    assert.equal(JSON.stringify(p).includes('New Name'), false, 'waiting changes never reach customers');
    assert.equal((await boss.get('/unread')).body.admin.edits, 1);
    assert.equal((await biz.get('/me/dashboard')).body.listings[0].changes, 'waiting');
    let q = (await boss.get('/admin/queue')).body.edits; assert.equal(q[0].id, lid); assert.deepEqual(q[0].changed.sort(), ['menu', 'name']);

    /* swapped after the admin looked: refused */
    let v = await adm(); assert.equal(v.edit.after.name, 'New Name');
    await save({ name: 'Swapped' });
    assert.equal((await boss.post('/admin/listings/' + lid + '/changes', { approve: true, rev: v.rev })).status, 409);
    assert.equal((await boss.post('/admin/listings/' + lid + '/changes', { approve: true })).status, 409);
    assert.equal((await biz.post('/admin/listings/' + lid + '/changes', { approve: true, rev: v.rev })).status, 404);

    /* turned down: reason needed, page unchanged, owner keeps their version */
    v = await adm();
    assert.equal((await boss.post('/admin/listings/' + lid + '/changes', { approve: false, rev: v.rev })).status, 400);
    assert.equal((await boss.post('/admin/listings/' + lid + '/changes', { approve: false, rev: v.rev, reason: 'Silly name' })).status, 200);
    assert.match(lastMail(biz.email, /weren't approved/).text, /Silly name/);
    assert.equal((await pub()).name, 'Edit Cuts');
    const mine = (await biz.get('/me/listings/' + lid)).body;
    assert.equal(mine.changes, 'declined'); assert.equal(mine.draft.name, 'Swapped');
    assert.equal((await boss.get('/unread')).body.admin.edits, 0);

    /* fixed and approved */
    await save({ name: 'Better Name' }); v = await adm();
    assert.equal((await boss.post('/admin/listings/' + lid + '/changes', { approve: true, rev: v.rev })).status, 200);
    assert.equal((await pub()).name, 'Better Name'); form.name = 'Better Name';
    assert.ok(lastMail(biz.email, /Better Name|Edit Cuts are live|are live/));

    /* hide and show again; a page the Board took down can't be brought back or edited by its owner */
    assert.equal((await biz.post('/me/listings/' + lid + '/hide')).body.status, 'closed');
    assert.equal((await anyone.get('/listings/' + lid)).status, 404);
    assert.ok(!(await anyone.get('/listings?kind=services&q=better')).body.items.length);
    assert.equal((await boss.post('/admin/listings/' + lid, { status: 'live' })).status, 400);
    assert.equal((await boss.get('/admin/listings?status=removed&q=better')).body.items[0].status, 'closed');
    assert.equal((await biz.post('/me/listings/' + lid + '/show')).body.status, 'live');
    assert.equal((await anyone.get('/listings/' + lid)).status, 200);
    await boss.post('/admin/listings/' + lid, { status: 'removed', reason: 'x' });
    assert.equal((await biz.post('/me/listings/' + lid + '/show')).status, 403);
    assert.equal((await biz.post('/me/listings/' + lid + '/hide')).status, 403);
    assert.equal((await save({})).status, 403);
    assert.equal((await anyone.get('/listings/' + lid)).status, 404);

    /* a listing that was never approved can be deleted by its owner */
    const l2 = (await biz.post('/listings', form)).body.listing.id;
    assert.equal((await biz.post('/me/listings/' + l2 + '/hide')).body.status, 'deleted');
    assert.equal((await boss.get('/admin/listings/' + l2)).status, 404);
  } finally { delete process.env.ADMIN_EMAILS; delete process.env.LISTING_APPROVAL; }
});

test('new pictures wait for an admin, are not cleaned up while they wait, and must be your own', async () => {
  const biz = await newUser('business', 'Picture Owner'), other = await newUser('business', 'Picture Other');
  process.env.LISTING_APPROVAL = '1';
  try {
    const form = { kind: 'services', name: 'Pic Cuts', cat: 'Hair', desc: 'x', contact: '@x', area: 'Lenton' };
    const lid = (await biz.post('/listings', form)).body.listing.id;
    await db.q("update listings set status = 'live' where id = $1", [lid]);
    for (const [i, o] of [['up_wait1', biz], ['up_other1', other]]) await db.q("insert into uploads (id, owner_id, purpose, url, created_at) values ($1, $2, 'photo', $3, now() - interval '5 days')", [i, o.user.id, '/x/' + i + '.webp']);
    assert.equal((await biz.post('/me/listings/' + lid, Object.assign({ photoIds: ['up_other1'] }, form))).status, 400);
    assert.equal((await biz.post('/me/listings/' + lid, Object.assign({ photoIds: ['up_wait1'], bannerId: 'up_wait1' }, form))).body.waiting, true);
    const l = (await biz.get('/listings/' + lid)).body.listing;
    assert.deepEqual(l.photos, []); assert.equal(l.banner, null);
    const rnd = Math.random; Math.random = () => 0;
    try { await biz.get('/meta'); for (let i = 0; i < 40 && await db.one("select 1 from uploads where id = 'up_other1'"); i++) await new Promise(r => setTimeout(r, 25)); } finally { Math.random = rnd; }
    assert.ok(!(await db.one("select 1 from uploads where id = 'up_other1'")), 'unused pictures are still cleaned up');
    assert.ok(await db.one("select 1 from uploads where id = 'up_wait1'"), 'a waiting picture is kept');
  } finally { delete process.env.LISTING_APPROVAL; }
});

test('new messages are emailed once until read, never while the chat is open, and can be switched off', async () => {
  const biz = await newUser('business', 'Mail Owner'), stu = await newUser('student', 'Mail Student');
  const lid = (await biz.post('/listings', { kind: 'services', name: 'Mail Cuts', cat: 'Hair', desc: 'x', contact: '@x', area: 'Lenton' })).body.listing.id;
  const count = c => outbox.filter(m => m.to === c.email && /New message/.test(m.subject)).length;
  const settle = () => new Promise(r => setTimeout(r, 120));
  const th = (await stu.post('/threads', { listingId: lid })).body.thread.id;
  await settle(); assert.equal(count(biz), 0, 'opening a chat without writing sends nothing');
  await stu.post(`/threads/${th}/messages`, { text: 'secret words http://bad.example' }); await settle();
  assert.equal(count(biz), 1);
  const m = lastMail(biz.email, /New message about Mail Cuts/);
  assert.match(m.text, /Mail Student sent you/); assert.ok(!/secret|bad\.example/.test(m.text + m.html), 'never includes what was written');
  assert.ok(m.text.includes(`messages.html?t=${th}&as=b&l=${lid}`));
  await stu.post(`/threads/${th}/messages`, { text: 'hello?' }); await settle();
  assert.equal(count(biz), 1, 'one email until they read it');
  assert.equal(count(stu), 0, 'the sender gets nothing');

  /* the business reads and replies: the student is emailed; the business has the chat open, so isn't */
  await biz.post(`/threads/${th}/read`); await biz.get(`/threads/${th}/messages`);
  await biz.post(`/threads/${th}/messages`, { text: 'Hi' }); await settle();
  assert.equal(count(stu), 1); assert.match(lastMail(stu.email, /New message from Mail Cuts/).text, /as=s/);
  await stu.post(`/threads/${th}/messages`, { text: 'Friday?' }); await settle();
  assert.equal(count(biz), 1, 'not while the chat is open');
  await db.q("update threads set business_here_at = now() - interval '1 minute' where id = $1", [th]);
  await stu.post(`/threads/${th}/messages`, { text: 'Or Saturday?' }); await settle();
  assert.equal(count(biz), 2, 'emailed again once they have read and left');

  /* switched off */
  assert.equal((await biz.get('/auth/me')).body.user.emailMessages, true);
  const pr = await biz.post('/me/profile', { emailMessages: false });
  assert.equal(pr.body.user.emailMessages, false); assert.equal(pr.body.user.name, 'Mail Owner');
  await biz.post(`/threads/${th}/read`); await db.q("update threads set business_here_at = null where id = $1", [th]);
  await stu.post(`/threads/${th}/messages`, { text: 'Hello' }); await settle();
  assert.equal(count(biz), 2);
});
