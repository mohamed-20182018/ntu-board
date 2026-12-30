/* The Board API (docs/API.md). One handler for every /api/v1/* request.
 *
 * Rules that hold for every route:
 * - Who you are comes only from the session cookie, checked here on the server on every request.
 * - Every permission (is this your listing, your conversation, your late fee) is checked here, never in the browser.
 * - Every query uses $1, $2 parameters.
 * - Errors return { error: { code, message } } and never a stack trace.
 */
const db = require('./db');
const { isDeepStrictEqual: same } = require('util');
const { HttpError, bad, need, str, has, LINKISH, id, token, sha256, EMAIL_RE, CATS, AREAS, km, price, coord, int, iso } = require('./util');
const { jsonBody, fileBody, checkOrigin, clientIp, floodCheck, send } = require('./http');
const { checkHuman, siteKey } = require('./human');
const { audit } = require('./security');
const sec = require('./security');
const { emails, appUrl } = require('./email');
const storage = require('./storage');

/* Work that should finish after the reply has gone (sending email), so how long a reply takes
   never shows whether an email address has an account. On Vercel, waitUntil keeps the function alive for it. */
function later(promise) {
  const p = Promise.resolve(promise).catch(e => console.error('[later]', e && e.message));
  if (process.env.VERCEL) { try { require('@vercel/functions').waitUntil(p); } catch (_) {} }
  return p;
}

const round1 = x => (x == null ? null : Math.round(x * 10) / 10);
const n = x => (x == null ? null : Number(x));
const byNewest = (a, b) => String(b || '').localeCompare(String(a || ''));

/* ---------------- users ---------------- */
async function avatarUrl(uploadId) {
  if (!uploadId) return null;
  const r = await db.one('select url from uploads where id = $1', [uploadId]);
  return r ? r.url : null;
}
/* Admins: accounts whose confirmed email is in ADMIN_EMAILS (comma separated; falls back to ADMIN_EMAIL). */
const adminEmails = () => String(process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
const isAdmin = u => !!(u && u.email_verified_at && adminEmails().includes(String(u.email).toLowerCase()));
async function pubUser(u, self) {
  const out = { id: u.id, name: u.name, type: u.type, avatar: await avatarUrl(u.avatar_id), bio: u.bio || '', createdAt: iso(u.created_at) };
  if (self) { out.email = u.email; out.emailMessages = u.email_messages; if (isAdmin(u)) out.admin = true;
    const un = await db.one('select count(*)::int as c from notices where user_id = $1 and seen_at is null', [u.id]); if (un.c) out.notices = un.c; } // an email address is only ever shown to its owner
  return out;
}
async function userStats(uid) {
  const r = await db.one(`select
      (select count(*)::int from appointments where user_id = $1) as appointments,
      (select count(*)::int from reviews where user_id = $1) as reviews,
      (select count(*)::int from late_fees where user_id = $1) as late_fees,
      (select count(*)::int from late_fees where user_id = $1 and status = 'unpaid') as defaults`, [uid]);
  return { appointments: r.appointments, reviews: r.reviews, lateFees: r.late_fees, lateFeeDefaults: r.defaults };
}
const feeView = f => ({ id: f.id, listingId: f.listing_id, listingName: f.listing_name || 'Business', amount: Number(f.amount), minutes: f.minutes, status: f.status, createdAt: iso(f.created_at) });
const FEE_SEL = 'select f.*, l.name as listing_name from late_fees f join listings l on l.id = f.listing_id';

async function profile(u, self) {
  const out = { user: await pubUser(u, self), stats: await userStats(u.id) };
  if (self) out.lateFees = (await db.q(FEE_SEL + ' where f.user_id = $1 order by f.created_at desc', [u.id])).map(feeView);
  if (u.type === 'business') out.listings = await summaries(await db.q(LSEL + " where l.owner_id = $1 and l.status = 'live' order by l.created_at desc", [u.id]));
  return out;
}

/* ---------------- listings ---------------- */
const LSEL = `select l.*, ua.url as avatar_url, ub.url as banner_url,
    coalesce((select json_agg(u.url order by p.ord) from jsonb_array_elements_text(l.photo_ids) with ordinality as p(pid, ord)
              join uploads u on u.id = p.pid), '[]'::json) as photo_urls,
    rs.cnt as review_count, rs.avg as review_avg
  from listings l
  left join uploads ua on ua.id = l.avatar_id
  left join uploads ub on ub.id = l.banner_id
  left join lateral (select count(*)::int as cnt, avg(rating)::float8 as avg from reviews r where r.listing_id = l.id) rs on true`;

function fromPrice(l) {
  const v = [].concat(...(l.menu || []).filter(g => g.group !== 'Add-ons').map(g => (g.items || []).map(i => { const m = String(i.price).match(/\d+(\.\d+)?/); return m ? parseFloat(m[0]) : NaN; }))).filter(x => !isNaN(x));
  return v.length ? Math.min(...v) : null;
}
function summary(l) {
  const from = l.kind === 'services' ? fromPrice(l) : null;
  return { id: l.id, kind: l.kind, area: l.area || null, name: l.name, cat: l.cat, sub: l.sub || null, desc: l.descr, meta: l.meta || [], contact: l.contact,
    avatar: l.avatar_url || null, banner: l.banner_url || null, photos: l.photo_urls || [],
    from: from == null ? null : 'From £' + (Number.isInteger(from) ? from : from.toFixed(2)), rating: round1(n(l.review_avg)), reviewCount: l.review_count || 0,
    status: l.status, example: !!l.example, promoted: !!l.promoted };
}
async function summaries(rows) { return rows.map(summary); }

/* Average seconds a business took to answer a student, per listing. Counts from the first message in a run of
   student messages to the business's next reply. Listings with no answered messages are left out. */
async function respTimes(ids) {
  const out = new Map();
  if (!ids.length) return out;
  const rows = await db.q(`with m as (
      select t.listing_id, m.thread_id, m.sender, m.created_at, m.seq,
             lag(m.sender) over (partition by m.thread_id order by m.seq) as prev
      from messages m join threads t on t.id = m.thread_id
      where m.sender <> 'system' and t.listing_id = any($1::text[]))
    select listing_id, avg(extract(epoch from (
        (select min(b.created_at) from messages b where b.thread_id = m.thread_id and b.sender = 'business' and b.seq > m.seq) - m.created_at)))::float8 as secs
    from m where sender = 'client' and prev is distinct from 'client'
    group by listing_id`, [ids]);
  rows.forEach(r => { if (r.secs != null) out.set(r.listing_id, Math.round(r.secs)); });
  return out;
}
async function respTime(listingId) { return (await respTimes([listingId])).get(listingId) ?? null; }

async function getListing(lid, user) {
  const l = await db.one(LSEL + ' where l.id = $1', [str(lid, 80)]);
  /* Taken-down listings only show for admins (who can put them back); pending and hidden ones for their owner and admins. */
  need(l && (l.status === 'live' || (user && isAdmin(user)) || (['pending', 'closed'].includes(l.status) && user && l.owner_id === user.id)), 404, 'not_found', 'That listing does not exist.');
  return l;
}
async function detail(l) {
  return Object.assign(summary(l), { menu: l.menu || [], policy: l.policy || null, sections: l.sections || [], ownerId: l.owner_id, avgResponseSeconds: await respTime(l.id) });
}
const liveServices = () => db.q(LSEL + " where l.kind = 'services' and l.status = 'live' order by l.created_at desc");
const distTo = (here, l) => (here && has(AREAS, l.area) && AREAS[l.area] ? km(here, AREAS[l.area]) : null);

/* Rankings page. period=week: most reviews in the last 7 days, then that week's average rating.
   period=all: a weighted rating (a few 5-star reviews don't beat many 4.8s), then review count.
   Optional category. Up to 20, best first, each with rank and the numbers it was ranked on. */
async function rankings(q) {
  const period = q.period === 'all' ? 'all' : 'week', category = str(q.category, 40);
  const limit = int(q.limit, 20, 1, 50);
  const recent = await db.q(`select listing_id, count(*)::int as cnt, avg(rating)::float8 as avg from reviews
                             where created_at > now() - interval '7 days' group by listing_id`);
  const week = {}; recent.forEach(r => { week[r.listing_id] = r; });
  let rows = (await liveServices()).filter(l => !category || l.cat === category).map(l => {
    const avg = n(l.review_avg), cnt = l.review_count || 0, prior = 4, w = 3;
    const wk = week[l.id];
    return { l, cnt, avg, weekCount: wk ? wk.cnt : 0, weekAvg: wk ? n(wk.avg) : null,
      weighted: avg == null ? null : (avg * cnt + prior * w) / (cnt + w) };
  });
  rows = period === 'week'
    ? rows.filter(r => r.weekCount > 0).sort((a, b) => b.weekCount - a.weekCount || (b.weekAvg || 0) - (a.weekAvg || 0) || b.cnt - a.cnt)
    : rows.filter(r => r.cnt > 0).sort((a, b) => b.weighted - a.weighted || b.cnt - a.cnt);
  return { period, category: category || null, items: rows.slice(0, limit).map((r, i) => Object.assign(summary(r.l),
    { rank: i + 1, weekReviews: r.weekCount, weekRating: round1(r.weekAvg) })) };
}

async function recommended(q) {
  const loc = coord(q), here = loc || (has(AREAS, q.area) ? AREAS[q.area] : null);
  const basis = loc ? 'location' : here ? 'area' : 'rating';
  const limit = int(q.limit, 6, 1, 24);
  const items = (await liveServices()).map(l => {
    const avg = n(l.review_avg), cnt = l.review_count || 0, prior = 4, w = 3;
    const rating = avg == null ? prior : (avg * cnt + prior * w) / (cnt + w);
    const d = distTo(here, l);
    return { l, d, score: rating + 0.25 * Math.log1p(cnt) - (here ? (d == null ? 0.35 : Math.min(d, 8) * 0.12) : 0) };
  }).sort((a, b) => b.score - a.score).slice(0, limit)
    .map(x => Object.assign(summary(x.l), { distanceKm: round1(x.d) }));
  return { basis, items };
}
async function promoted(q) {
  const here = coord(q), limit = int(q.limit, 5, 1, 10);
  const category = str(q.category, 40), sub = str(q.sub, 40);
  const match = l => (!category || l.cat === category) && (!sub || l.sub === sub);
  const items = (await liveServices()).filter(l => l.promoted && (q.fill === 'true' || match(l)))
    .map(l => ({ l, m: match(l) ? 1 : 0, d: distTo(here, l), r: n(l.review_avg) || 0 }))
    .sort((a, b) => (b.m - a.m) || (here ? ((a.d == null ? 1e9 : a.d) - (b.d == null ? 1e9 : b.d)) : (b.r - a.r)))
    .slice(0, limit).map(x => Object.assign(summary(x.l), { distanceKm: round1(x.d) }));
  return { items };
}
async function top() {
  const items = (await liveServices()).sort((a, b) => (n(b.review_avg) || 0) - (n(a.review_avg) || 0) || (b.review_count - a.review_count))
    .slice(0, 8).map(l => ({ id: l.id, name: l.name, cat: l.cat, rating: round1(n(l.review_avg)), reviewCount: l.review_count || 0 }));
  return { items };
}
async function list(q) {
  if (q.kind === 'official') return { items: [], total: 0, facets: { subs: {} } };
  need(has(CATS, q.kind), 400, 'validation_failed', 'kind must be services or socs.');
  const term = str(q.q, 100).toLowerCase(), limit = int(q.limit, 24, 1, 100), offset = int(q.offset, 0, 0, 100000);
  const category = str(q.category, 40), sub = str(q.sub, 40), minRating = Math.max(0, Math.min(5, Number(q.minRating) || 0));
  const rows = await db.q(LSEL + " where l.kind = $1 and l.status = 'live' and ($2 = '' or l.cat = $2) order by l.created_at desc", [q.kind, category]);
  const hay = l => [l.name, l.cat, l.sub || '', l.descr, ...(l.meta || []), ...[].concat(...(l.menu || []).map(g => [g.group || '', ...(g.items || []).map(i => i.name)]))].join(' ').toLowerCase();
  const base = rows.filter(l => (!term || hay(l).includes(term)) && (!minRating || (n(l.review_avg) || 0) >= minRating));
  const subs = {}; base.forEach(l => { if (l.sub) subs[l.sub] = (subs[l.sub] || 0) + 1; });
  let out = base.filter(l => !sub || l.sub === sub);
  const here = coord(q);
  const dist = l => distTo(here, l);
  let resp = null;
  if (q.sort === 'reply') resp = await respTimes(out.map(l => l.id));
  const price = l => { const f = fromPrice(l); return f == null ? Infinity : f; };
  const rate = l => n(l.review_avg) || 0, cnt = l => l.review_count || 0, reply = l => (resp && resp.has(l.id) ? resp.get(l.id) : Infinity);
  const sorts = { near: (a, b) => (dist(a) ?? 1e9) - (dist(b) ?? 1e9), top: (a, b) => rate(b) - rate(a) || cnt(b) - cnt(a), price: (a, b) => price(a) - price(b), reviews: (a, b) => cnt(b) - cnt(a), reply: (a, b) => reply(a) - reply(b) };
  if (sorts[q.sort]) out = out.slice().sort(sorts[q.sort]);
  return { items: out.slice(offset, offset + limit).map(l => Object.assign(summary(l), { distanceKm: round1(dist(l)) })), total: out.length, facets: { subs } };
}

async function ownedUploads(ids, userId) {
  const want = [...new Set(ids.filter(Boolean))];
  if (!want.length) return true;
  const rows = await db.q('select id from uploads where id = any($1::text[]) and owner_id = $2', [want, userId]);
  return rows.length === want.length;
}

/* Checks everything typed in the listing form (new or edited) and returns it as table columns. */
async function readListing(user, kind, b, had = []) { // had: pictures already on this listing, which may stay
  const name = str(b.name, 80), cat = str(b.cat, 40), desc = str(b.desc, 200), contact = str(b.contact, 120);
  const miss = [!name && 'a name', !cat && 'a category', !desc && 'a short description', !contact && 'a way to contact you'].filter(Boolean);
  if (miss.length) throw bad('Add ' + miss.join(', ') + ' to continue.');
  if (!CATS[kind].includes(cat)) throw bad('That category is not available.');
  const meta = (Array.isArray(b.meta) ? b.meta : []).map(x => str(x, 60)).filter(Boolean).slice(0, 6);
  const menu = (Array.isArray(b.menu) ? b.menu : []).slice(0, 6).map(g => ({
    group: g && g.group ? str(g.group, 40) || null : null,
    items: (Array.isArray(g && g.items) ? g.items : []).slice(0, 30).map(i => ({ name: str(i && i.name, 80), price: price(i && i.price) })).filter(i => i.name)
  })).filter(g => g.items.length);
  /* customers add these to a basket and see a total, so every item needs a real price */
  const unpriced = [].concat(...menu.map(g => g.items)).find(i => !i.price);
  if (unpriced) throw bad(`Add a price in pounds for "${unpriced.name}", like 25 or 12.50.`);
  const sections = (Array.isArray(b.sections) ? b.sections : []).slice(0, 6).map(x => ({
    title: str(x && x.title, 30), items: (Array.isArray(x && x.items) ? x.items : []).map(t => str(t, 200)).filter(Boolean).slice(0, 6)
  })).filter(x => x.title && x.items.length);
  const photo_ids = (Array.isArray(b.photoIds) ? b.photoIds : []).map(x => str(x, 60)).filter(Boolean).slice(0, 4);
  const avatar_id = str(b.avatarId, 60) || null, banner_id = str(b.bannerId, 60) || null;
  if (!(await ownedUploads([...photo_ids, avatar_id, banner_id].filter(x => !had.includes(x)), user.id))) throw bad('One of your pictures is missing. Upload it again.');
  const area = str(b.area, 40), svc = kind === 'services';
  if (svc && !has(AREAS, area)) throw bad('Choose your area, or Online.');
  return { name, cat, sub: svc ? str(b.sub, 40) || null : null, area: svc ? area : null, descr: desc, meta, contact, menu,
    policy: str(b.policy, 400) || null, sections, avatar_id, banner_id, photo_ids };
}
/* The columns an owner can change. true: stored as JSON. Fixed names, never input. */
const CONTENT = { name: 0, cat: 0, sub: 0, area: 0, descr: 0, meta: 1, contact: 0, menu: 1, policy: 0, sections: 1, avatar_id: 0, banner_id: 0, photo_ids: 1 };
const contentOf = l => Object.fromEntries(Object.keys(CONTENT).map(k => [k, l[k] ?? (CONTENT[k] ? [] : null)]));
/* "name = $4, ..." and its values, numbered from `from` */
function setContent(c, from) {
  const ks = Object.keys(CONTENT);
  return { sql: ks.map((k, i) => `${k} = $${from + i}${CONTENT[k] ? '::jsonb' : ''}`).join(', '), args: ks.map(k => (CONTENT[k] ? JSON.stringify(c[k]) : c[k])) };
}
const approvalOn = () => ['1', 'on', 'true'].includes(String(process.env.LISTING_APPROVAL || '').toLowerCase());
const reviewLink = lid => `${appUrl()}/business.html?id=${encodeURIComponent(lid)}&from=admin`;

async function createListing(user, b) {
  need(user.type === 'business', 403, 'forbidden', 'Listing is for business accounts. Switch your account to a business account first.');
  const kind = b.kind;
  need(has(CATS, kind), 400, 'validation_failed', 'Choose what you are registering.');
  await sec.limit('listing:' + user.id, 10, 86400, 'You have added a lot of listings today. Try again tomorrow.');
  const c = await readListing(user, kind, b), status = approvalOn() ? 'pending' : 'live', lid = id('lst');
  await db.q(`insert into listings (id, kind, owner_id, status, name, cat, sub, area, descr, meta, contact, menu, policy, avatar_id, banner_id, photo_ids, sections)
              values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12::jsonb, $13, $14, $15, $16::jsonb, $17::jsonb)`,
    [lid, kind, user.id, status, c.name, c.cat, c.sub, c.area, c.descr, JSON.stringify(c.meta), c.contact, JSON.stringify(c.menu), c.policy,
      c.avatar_id, c.banner_id, JSON.stringify(c.photo_ids), JSON.stringify(c.sections)]);
  audit('listing_create', { user: user.id, listing: lid, status });
  if (status === 'pending') later(emails.admin('New listing to approve', [`"${c.name}" (${kind}, ${c.cat}) by user ${user.id}.`, `Review and approve it: ${reviewLink(lid)}`]));
  return { status: 201, body: { listing: await detail(await db.one(LSEL + ' where l.id = $1', [lid])) } };
}

/* ---------------- editing a listing ---------------- */
/* What can change without an admin looking first: prices, the area (picked from our list) and taking things off.
   Anything with new words or pictures waits, so nobody can get approved and then swap in something bad. */
function instantPart(live, next) {
  const out = Object.assign({}, live, { area: next.area });
  const within = (a, b) => a.every(x => b.some(y => same(x, y)));
  for (const k of ['meta', 'photo_ids']) if (within(next[k], live[k])) out[k] = next[k];
  for (const k of ['policy', 'avatar_id', 'banner_id']) if (!next[k]) out[k] = null;
  if (next.sections.every(s => live.sections.some(o => o.title === s.title && within(s.items, o.items || [])))) out.sections = next.sections;
  /* prices, matched by item name (the 2nd "Fade" goes with the 2nd "Fade") */
  const pool = {}, key = (g, i) => JSON.stringify([g.group || null, i.name]);
  next.menu.forEach(g => g.items.forEach(i => (pool[key(g, i)] = pool[key(g, i)] || []).push(i.price)));
  const priced = live.menu.map(g => ({ group: g.group || null, items: (g.items || []).map(i => { const p = (pool[key(g, i)] || []).shift(); return Object.assign({}, i, p ? { price: p } : {}); }) }));
  out.menu = Object.values(pool).some(left => left.length) ? priced : next.menu; // something left over is a new item
  return out;
}
/* A version of a listing the way the form and the admin page use it, with picture addresses. */
async function formView(c) {
  const ids = [c.avatar_id, c.banner_id, ...c.photo_ids].filter(Boolean), url = {};
  if (ids.length) (await db.q('select id, url from uploads where id = any($1::text[])', [ids])).forEach(u => { url[u.id] = u.url; });
  const pic = i => (i && url[i] ? { id: i, url: url[i] } : null);
  return { name: c.name, cat: c.cat, sub: c.sub, area: c.area, desc: c.descr, meta: c.meta, contact: c.contact, menu: c.menu, policy: c.policy, sections: c.sections,
    avatar: pic(c.avatar_id), banner: pic(c.banner_id), photos: c.photo_ids.map(pic).filter(Boolean) };
}
const EDITS = "l.status = 'live' and l.draft is not null and not (l.draft ? 'declined')"; // changes waiting for an admin
const changesOf = l => (!l.draft ? null : l.draft.declined ? 'declined' : 'waiting');
async function ownListing(lid, user) {
  const l = await db.one('select * from listings where id = $1 and owner_id = $2', [str(lid, 80), user.id]);
  need(l, 404, 'not_found', 'That listing does not exist.');
  need(l.status !== 'removed', 403, 'forbidden', 'The Board took this page down, so it can’t be changed. Your dashboard says why.');
  return l;
}
async function editView(l) {
  const rs = await db.one('select count(*)::int as c, avg(rating)::float8 as avg from reviews where listing_id = $1', [l.id]);
  return { id: l.id, kind: l.kind, status: l.status, rating: round1(n(rs.avg)), reviewCount: rs.c, review: approvalOn(), changes: changesOf(l),
    live: await formView(contentOf(l)), draft: l.draft ? await formView(contentOf(l.draft)) : null };
}
async function saveListing(user, lid, b) {
  const l = await ownListing(lid, user);
  await sec.limit('listing-edit:' + user.id, 40, 3600, 'You’ve made a lot of changes. Try again in a while.');
  const live = contentOf(l), next = await readListing(user, l.kind, b, [live.avatar_id, live.banner_id, ...live.photo_ids]);
  let now = next, draft = null;
  if (approvalOn() && l.status !== 'pending') {
    now = instantPart(live, next);
    if (!same(now, next)) draft = next;
  }
  const set = setContent(now, 5);
  const ok = await db.one(`update listings set rev = $2, draft = $3::jsonb, ${set.sql} where id = $1 and rev is not distinct from $4 and status <> 'removed' returning id`,
    [l.id, id('rv'), draft && JSON.stringify(draft), l.rev, ...set.args]);
  need(ok, 409, 'conflict', 'This listing was changed somewhere else. Close this and open it again.');
  audit('listing_edit', { user: user.id, listing: l.id, waiting: !!draft });
  if (draft && changesOf(l) !== 'waiting') later(emails.admin('Changes to approve', [`The owner of "${l.name}" changed their page.`, `See what changed: ${reviewLink(l.id)}`]));
  return { body: { status: l.status, waiting: !!draft } };
}
/* Hide: customers can't see it, reviews and chats are kept, and the owner can show it again.
   A listing nobody has approved yet is deleted instead, so hiding can't be a way round approval. */
async function hideListing(user, lid) {
  const l = await ownListing(lid, user);
  if (l.status === 'pending') {
    const gone = await db.one("delete from listings l where id = $1 and status = 'pending' and not exists (select 1 from threads t where t.listing_id = l.id) returning id", [l.id]);
    need(gone, 409, 'conflict', 'This listing can’t be deleted right now. Try again.');
    audit('listing_delete', { user: user.id, listing: l.id });
    return { body: { status: 'deleted' } };
  }
  await db.q("update listings set status = 'closed' where id = $1 and status = 'live'", [l.id]);
  audit('listing_hide', { user: user.id, listing: l.id });
  return { body: { status: 'closed' } };
}
async function showListing(user, lid) {
  const l = await ownListing(lid, user);
  need(l.status !== 'pending', 400, 'validation_failed', 'This listing is still waiting for approval.');
  await db.q("update listings set status = 'live' where id = $1 and status = 'closed'", [l.id]);
  audit('listing_show', { user: user.id, listing: l.id });
  return { body: { status: 'live' } };
}

/* ---------------- uploads ---------------- */
async function upload(user, req) {
  await sec.limit('upload:' + user.id, 30, 3600, 'Too many uploads. Wait a bit and try again.');
  const { fields, file } = await fileBody(req);
  const purpose = ['avatar', 'banner', 'photo'].includes(fields.purpose) ? fields.purpose : 'photo';
  need(file && file.length, 400, 'validation_failed', 'Choose a picture to upload.');
  const data = await storage.processImage(file, purpose);
  const uid = id('up');
  const url = await storage.store(uid, data);
  await db.q('insert into uploads (id, owner_id, purpose, url, bytes) values ($1, $2, $3, $4, $5)', [uid, user.id, purpose, url, data.length]);
  return { status: 201, body: { id: uid, url } };
}

/* ---------------- reviews ---------------- */
async function viewer(l, user) {
  if (!user) return { canReview: false, reason: 'login' };
  if (await db.one('select 1 from reviews where listing_id = $1 and user_id = $2', [l.id, user.id])) return { canReview: false, reason: 'already_reviewed' };
  if (!(await db.one('select 1 from appointments where user_id = $1 and listing_id = $2', [user.id, l.id]))) return { canReview: false, reason: 'no_appointment' };
  return { canReview: true, reason: null };
}
const reviewView = (r, user) => ({ id: r.id, rating: r.rating, text: r.text, author: r.author, createdAt: iso(r.created_at), mine: !!user && r.user_id === user.id, verified: !!r.verified, example: !!r.example });
async function reviews(l, user) {
  const rs = await db.q('select * from reviews where listing_id = $1 order by created_at desc', [l.id]);
  const counts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }; rs.forEach(r => counts[r.rating]++);
  const avg = rs.length ? rs.reduce((a, r) => a + r.rating, 0) / rs.length : null;
  return { items: rs.map(r => reviewView(r, user)), summary: { avg: round1(avg), count: rs.length, counts }, viewer: await viewer(l, user) };
}
async function postReview(l, user, b) {
  const v = await viewer(l, user);
  if (!v.canReview) {
    if (v.reason === 'already_reviewed') throw new HttpError(409, 'conflict', 'You have already reviewed this business.');
    throw new HttpError(403, 'not_eligible', 'You can review once your appointment has been marked complete.');
  }
  const rating = parseInt(b.rating, 10), text = str(b.text, 300), okRating = rating >= 1 && rating <= 5;
  if (!okRating || !text) throw bad('Add ' + [!okRating && 'a rating', !text && 'a few words'].filter(Boolean).join(', ') + ' to post.');
  const r = await db.one(`insert into reviews (id, listing_id, user_id, author, rating, text) values ($1, $2, $3, $4, $5, $6)
                          on conflict (listing_id, user_id) do nothing returning *`, [id('r'), l.id, user.id, user.name, rating, text]);
  need(r, 409, 'conflict', 'You have already reviewed this business.');
  return { status: 201, body: { review: reviewView(r, user) } };
}

/* ---------------- messages ---------------- */
const THREAD_SEL = `select t.*, l.name as l_name, l.cat as l_cat, l.sub as l_sub, l.owner_id as l_owner, ua.url as l_avatar,
    rs.cnt as l_count, rs.avg as l_avg, c.name as c_name, uc.url as c_avatar,
    (select count(*)::int from late_fees f where f.user_id = t.client_id and f.status = 'unpaid') as c_defaults,
    exists (select 1 from appointments a where a.user_id = t.client_id and a.listing_id = t.listing_id) as appt,
    lm.id as lm_id, lm.sender as lm_sender, lm.text as lm_text, lm.created_at as lm_at,
    (t.client_typing_at > now() - interval '6 seconds') as client_typing,
    (t.business_typing_at > now() - interval '6 seconds') as business_typing,
    (select max(m2.created_at) from messages m2 where m2.thread_id = t.id) as last_at
  from threads t
  join listings l on l.id = t.listing_id
  left join uploads ua on ua.id = l.avatar_id
  join users c on c.id = t.client_id
  left join uploads uc on uc.id = c.avatar_id
  left join lateral (select count(*)::int as cnt, avg(rating)::float8 as avg from reviews r where r.listing_id = l.id) rs on true
  left join lateral (select * from messages m where m.thread_id = t.id order by (m.sender <> 'system') desc, m.seq desc limit 1) lm on true`;

async function threadViews(rows, role) {
  if (!rows.length) return [];
  const resp = await respTimes([...new Set(rows.map(t => t.listing_id))]);
  const fees = await db.q(FEE_SEL + ' where f.thread_id = any($1::text[]) order by f.created_at', [rows.map(t => t.id)]);
  return rows.map(t => ({
    id: t.id, listingId: t.listing_id, listingName: t.l_name, listingCat: t.l_cat, listingSub: t.l_sub || null, listingAvatar: t.l_avatar || null,
    listingRating: round1(n(t.l_avg)), listingReviewCount: t.l_count || 0, avgResponseSeconds: resp.get(t.listing_id) ?? null,
    clientId: t.client_id, clientName: t.c_name, clientAvatar: t.c_avatar || null, clientLateFeeDefaults: t.c_defaults,
    lastMessage: t.lm_id ? { id: t.lm_id, from: t.lm_sender, text: t.lm_text, createdAt: iso(t.lm_at) } : null,
    unread: role === 'business' ? t.unread_business : t.unread_client,
    lateFees: fees.filter(f => f.thread_id === t.id).map(feeView),
    appointmentCompleted: !!t.completed || !!t.appt,
    ...receipts(t, role)
  })).sort((a, b) => byNewest((a.lastMessage || {}).createdAt, (b.lastMessage || {}).createdAt));
}
/* What one side may know about the other: when they last read the chat (read receipts) and whether they are typing now. */
const receipts = (t, role) => role === 'business'
  ? { otherReadAt: iso(t.client_read_at), otherTyping: !!t.client_typing }
  : { otherReadAt: iso(t.business_read_at), otherTyping: !!t.business_typing };
async function threadView(tid, role) { return (await threadViews(await db.q(THREAD_SEL + ' where t.id = $1', [tid]), role))[0]; }

/* Loads a conversation and works out whether the user is the student (client) or the business in it.
   Anyone else gets 404, so ids of other people's conversations reveal nothing. */
async function myThread(tid, user) {
  const t = await db.one('select t.*, l.owner_id, l.name as listing_name from threads t join listings l on l.id = t.listing_id where t.id = $1', [str(tid, 80)]);
  const isClient = t && t.client_id === user.id, owns = t && t.owner_id === user.id;
  need(isClient || owns, 404, 'not_found', 'That conversation does not exist.');
  return { t, role: owns ? 'business' : 'client' };
}
const msgView = m => ({ id: m.id, threadId: m.thread_id, from: m.sender, type: m.sender === 'system' ? 'system' : 'text', text: m.text, createdAt: iso(m.created_at), auto: false, lateFeeId: m.late_fee_id || undefined });
async function addMsg(tid, sender, text, lateFeeId) {
  return db.one('insert into messages (id, thread_id, sender, text, late_fee_id) values ($1, $2, $3, $4, $5) returning *', [id('m'), tid, sender, text, lateFeeId || null]);
}
const bumpUnread = (tid, role) => db.q(role === 'business'
  ? 'update threads set unread_business = unread_business + 1 where id = $1'
  : 'update threads set unread_client = unread_client + 1 where id = $1', [tid]);
async function msgs(tid, after) {
  if (after) {
    const a = await db.one('select seq from messages where id = $1 and thread_id = $2', [str(after, 80), tid]);
    if (a) return (await db.q('select * from messages where thread_id = $1 and seq > $2 order by seq', [tid, a.seq])).map(msgView);
  }
  return (await db.q('select * from messages where thread_id = $1 order by seq', [tid])).map(msgView);
}

/* Emails someone about a new message: once, until they've opened the chat again, and not while they have it open.
   The email never includes the message, so it can't be used to send people anything. */
async function mailMessage(t, to, fromName, listingName, listingId) {
  /* to is one of two fixed words, never input */
  const r = to === 'business' ? 'business' : 'client';
  const go = await db.one(`update threads set ${r}_mailed_at = now() where id = $1
      and (${r}_mailed_at is null or ${r}_mailed_at < ${r}_read_at)
      and (${r}_here_at is null or ${r}_here_at < now() - interval '20 seconds') returning client_id`, [t.id]);
  if (!go) return;
  const u = r === 'business' ? await db.one('select u.* from users u join listings l on l.owner_id = u.id where l.id = $1', [listingId]) : await db.one('select * from users where id = $1', [go.client_id]);
  if (!u || !u.email_messages || !(await quietLimit('msg-mail:' + u.id, 20, 3600))) return;
  const link = `${appUrl()}/messages.html?` + new URLSearchParams(r === 'business' ? { t: t.id, as: 'b', l: listingId } : { t: t.id, as: 's' });
  await emails.message(u.email, u.name, fromName, r === 'business' ? listingName : null, link);
}
/* Remembers that someone has the chat open (written at most every 10 seconds). */
const hereNow = (tid, role) => { const r = role === 'business' ? 'business' : 'client';
  return db.q(`update threads set ${r}_here_at = now() where id = $1 and (${r}_here_at is null or ${r}_here_at < now() - interval '10 seconds')`, [tid]); };

async function openThread(user, b) {
  const l = await getListing(b.listingId, user);
  need(l.kind === 'services', 400, 'validation_failed', 'You can only message businesses.');
  need(l.owner_id, 400, 'validation_failed', 'This is an example listing, so it cannot take messages.');
  need(l.owner_id !== user.id, 400, 'validation_failed', 'That is your own listing.');
  const text = str(b.text, 500);
  if (text) await sec.limit('msg:' + user.id, 30, 60, 'You are sending messages very fast. Wait a moment.');
  if (!(await db.one('select 1 from threads where listing_id = $1 and client_id = $2', [l.id, user.id])))
    await sec.limit('newchat:' + user.id, 30, 3600, 'You’ve started a lot of conversations. Try again later.');
  let t = await db.one('insert into threads (id, listing_id, client_id) values ($1, $2, $3) on conflict (listing_id, client_id) do nothing returning *', [id('th'), l.id, user.id]);
  const created = !!t;
  if (!t) t = await db.one('select * from threads where listing_id = $1 and client_id = $2', [l.id, user.id]);
  if (text) {
    await addMsg(t.id, 'client', text); await bumpUnread(t.id, 'business');
    await db.q('update threads set client_typing_at = null, client_read_at = now() where id = $1', [t.id]);
    later(mailMessage(t, 'business', user.name, l.name, l.id));
  }
  return { status: created ? 201 : 200, body: { thread: await threadView(t.id, 'client') } };
}

/* column is one of two fixed names, never input */
const noticesFor = async (column, value) => (await db.q(`select n.*, l.name as listing_name from notices n join listings l on l.id = n.listing_id
    where ${column === 'n.user_id' ? 'n.user_id' : 'n.listing_id'} = $1 order by n.created_at desc limit 20`, [value]))
  .map(x => ({ id: x.id, listingId: x.listing_id, listingName: x.listing_name, kind: x.kind, text: x.text, createdAt: iso(x.created_at), seen: !!x.seen_at }));
/* Tells the owner by email and on their dashboard. Example listings have no owner, so there's nobody to tell. */
async function notify(l, kind, text) {
  if (!l.owner_id) return;
  await db.q('insert into notices (id, user_id, listing_id, kind, text) values ($1, $2, $3, $4, $5)', [id('nt'), l.owner_id, l.id, kind, text]);
  const o = await db.one('select name, email from users where id = $1', [l.owner_id]);
  if (o) later(emails.notice(o.email, o.name, l.name, kind, text));
}

async function dashboard(user) {
  if (user.type !== 'business') {
    const ts = await db.q(THREAD_SEL + ' where t.client_id = $1', [user.id]);
    const appts = await db.q(`select a.*, l.name, l.cat, u.url as avatar from appointments a join listings l on l.id = a.listing_id
                              left join uploads u on u.id = l.avatar_id where a.user_id = $1 order by a.created_at desc`, [user.id]);
    const mine = await db.q('select r.*, l.name as listing_name from reviews r join listings l on l.id = r.listing_id where r.user_id = $1 order by r.created_at desc', [user.id]);
    const reviewed = new Set(mine.map(r => r.listing_id));
    return { role: 'student',
      stats: { conversations: ts.length, unread: ts.reduce((s, t) => s + t.unread_client, 0), appointments: appts.length, reviews: mine.length },
      toReview: appts.filter(a => !reviewed.has(a.listing_id)).map(a => ({ listingId: a.listing_id, name: a.name, cat: a.cat, avatar: a.avatar || null, at: iso(a.created_at) })),
      threads: (await threadViews(ts, 'client')).slice(0, 6),
      reviews: mine.map(r => ({ id: r.id, listingId: r.listing_id, listingName: r.listing_name, rating: r.rating, text: r.text, createdAt: iso(r.created_at) })) };
  }
  const ls = await db.q(LSEL + ' where l.owner_id = $1 order by l.created_at desc', [user.id]);
  const ids = ls.map(l => l.id);
  const resp = await respTimes(ids);
  const ts = await db.q(THREAD_SEL + ' where l.owner_id = $1', [user.id]);
  const revs = await db.q('select r.*, l.name as listing_name from reviews r join listings l on l.id = r.listing_id where l.owner_id = $1 order by r.created_at desc', [user.id]);
  const appts = await db.one('select count(*)::int as c from appointments a join listings l on l.id = a.listing_id where l.owner_id = $1', [user.id]);
  const gaps = [...resp.values()];
  const tv = await threadViews(ts, 'business');
  return { role: 'business', notices: await noticesFor('n.user_id', user.id),
    stats: { rating: revs.length ? round1(revs.reduce((a, r) => a + r.rating, 0) / revs.length) : null, reviewCount: revs.length,
      avgResponseSeconds: gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null,
      unread: ts.reduce((s, t) => s + t.unread_business, 0), openChats: ts.length, appointments: appts.c },
    needsReply: tv.filter(t => t.unread > 0 || (t.lastMessage && t.lastMessage.from === 'client')).slice(0, 8),
    listings: ls.map(l => Object.assign(summary(l), { changes: changesOf(l), avgResponseSeconds: resp.get(l.id) ?? null })),
    reviews: revs.slice(0, 5).map(r => ({ id: r.id, listingId: r.listing_id, listingName: r.listing_name, rating: r.rating, text: r.text, author: r.author, createdAt: iso(r.created_at) })) };
}

/* ---------------- auth ---------------- */
const VERIFY_MIN = 24 * 60, RESET_MIN = 30;
/* A new one-time link. Only the hash of the link is stored.
   Reset links: a new one cancels the older ones.
   Sign-up links: each one carries the password hash from the sign-up that sent it, and opening it sets that password.
   So if someone signs up with an address they don't own, the real owner signing up afterwards and opening their own
   link ends up with their own password, never the other person's. */
async function issueToken(userId, purpose, minutes, data) {
  if (purpose !== 'verify') await db.q('update auth_tokens set used_at = now() where user_id = $1 and purpose = $2 and used_at is null', [userId, purpose]);
  const t = token();
  await db.q('insert into auth_tokens (token_hash, user_id, purpose, expires_at, data) values ($1, $2, $3, now() + make_interval(mins => $4), $5)', [sha256(t), userId, purpose, minutes, data || null]);
  return t;
}
/* Uses up a link. Returns { user_id, data }, or null if the link is wrong, used or expired. Works only once, even if clicked twice at the same moment. */
async function useToken(raw, purpose) {
  if (typeof raw !== 'string' || raw.length < 20 || raw.length > 100) return null;
  return db.one(`update auth_tokens set used_at = now()
    where token_hash = $1 and purpose = $2 and used_at is null and expires_at > now() returning user_id, data`, [sha256(raw), purpose]);
}
const cleanEmail = v => str(v, 254).toLowerCase();
/* Rate limit that never reveals itself: used where a 429 would hint that an address exists. Returns false when over. */
async function quietLimit(key, max, windowSec) { try { await sec.limit(key, max, windowSec); return true; } catch (_) { return false; } }

async function sendVerify(u, pwHash) {
  if (!(await quietLimit('verify-mail:' + u.id, 3, 3600))) return;
  const t = await issueToken(u.id, 'verify', VERIFY_MIN, pwHash || u.password_hash);
  later(emails.verify(u.email, u.name, t));
}

async function signup(req, b) {
  const ip = clientIp(req);
  await sec.limit('signup-ip:' + ip, 30, 3600, 'Too many sign-ups from this connection. Try again later.');
  const name = str(b.name, 40), email = cleanEmail(b.email), pw = typeof b.password === 'string' ? b.password : '';
  const miss = [];
  if (!name) miss.push('your name');
  if (!EMAIL_RE.test(email)) miss.push('a valid email address');
  const pwErr = sec.validPassword(pw, email);
  if (miss.length) throw bad('Add ' + miss.join(', ') + '.');
  if (LINKISH.test(name)) throw bad('Use just your name, without links or email addresses.');
  if (pwErr) throw bad(pwErr);
  await checkHuman(b.turnstileToken, ip);
  const type = b.type === 'business' ? 'business' : 'student';
  const hash = await sec.hashPassword(pw); // always hash, so both paths take the same time
  const uid = id('u');
  const created = await db.one(`insert into users (id, email, name, type, password_hash) values ($1, $2, $3, $4, $5)
                                on conflict (email) do nothing returning *`, [uid, email, name, type, hash]);
  audit(created ? 'signup' : 'signup_existing_email', { user: created ? created.id : undefined, ip });
  if (created) await sendVerify(created);
  else {
    const existing = await db.one('select * from users where email = $1', [email]);
    if (existing && !existing.email_verified_at) await sendVerify(existing, hash);
    else if (existing && await quietLimit('exists-mail:' + existing.id, 2, 3600)) later(emails.alreadyRegistered(existing.email, existing.name));
  }
  /* Same answer whether or not the email already had an account, so sign-up can't be used to find out who is registered. */
  return { status: 202, body: { pending: true, email } };
}

async function login(req, b) {
  const email = cleanEmail(b.email), pw = typeof b.password === 'string' ? b.password.slice(0, 200) : '';
  const ip = clientIp(req);
  await sec.limit('login-ip:' + ip, 100, 900, 'Too many login attempts. Wait 15 minutes and try again.');
  await sec.limit('login-email:' + email, 8, 900, 'Too many login attempts. Wait 15 minutes and try again.');
  const u = email ? await db.one('select * from users where email = $1', [email]) : null;
  const ok = await sec.checkPassword(u && u.password_hash, pw);
  if (!u || !ok) { audit('login_failed', { user: u ? u.id : undefined, email: u ? undefined : email, ip }); throw new HttpError(401, 'invalid_credentials', 'Email or password is wrong.'); }
  if (!u.email_verified_at) {
    audit('login_unverified', { user: u.id, ip });
    await sendVerify(u);
    throw new HttpError(403, 'email_unverified', 'Confirm your email first. We’ve sent you a new link. Check your inbox and spam folder.');
  }
  await sec.endSession(req); // drop any session this browser already had, then start a fresh one
  const cookie = await sec.createSession(u.id);
  audit('login', { user: u.id, ip });
  return { body: { user: await pubUser(u, true) }, headers: { 'Set-Cookie': cookie } };
}

async function verify(req, b) {
  await sec.limit('verify-ip:' + clientIp(req), 30, 3600);
  const tk = await useToken(b.token, 'verify');
  need(tk, 400, 'invalid_token', 'This link has expired or has already been used. Log in and we’ll send you a new one.');
  const was = await db.one('select email_verified_at from users where id = $1', [tk.user_id]);
  need(was, 400, 'invalid_token', 'This link has expired or has already been used. Log in and we’ll send you a new one.');
  let u;
  if (was.email_verified_at) u = await db.one('select * from users where id = $1', [tk.user_id]); // already confirmed: just log in
  else {
    u = await db.one('update users set email_verified_at = now(), password_hash = coalesce($2, password_hash) where id = $1 returning *', [tk.user_id, tk.data]);
    await sec.endAllSessions(u.id);
    await db.q("update auth_tokens set used_at = now() where user_id = $1 and purpose = 'verify' and used_at is null", [u.id]);
    audit('email_verified', { user: u.id, ip: clientIp(req) });
  }
  await sec.endSession(req); // drop any session this browser already had, then start a fresh one
  const cookie = await sec.createSession(u.id);
  return { body: { user: await pubUser(u, true) }, headers: { 'Set-Cookie': cookie } };
}

async function resendVerification(req, b) {
  await sec.limit('resend-ip:' + clientIp(req), 10, 3600);
  const email = cleanEmail(b.email);
  if (EMAIL_RE.test(email)) {
    const u = await db.one('select * from users where email = $1', [email]);
    if (u && !u.email_verified_at) await sendVerify(u);
  }
  return { status: 204 };
}

async function forgot(req, b) {
  const ip = clientIp(req);
  await sec.limit('forgot-ip:' + ip, 20, 3600, 'Too many requests. Try again later.');
  const email = cleanEmail(b.email);
  need(EMAIL_RE.test(email), 400, 'validation_failed', 'Enter the email address you signed up with.');
  await checkHuman(b.turnstileToken, ip);
  const u = await db.one('select * from users where email = $1', [email]);
  if (u && await quietLimit('reset-mail:' + u.id, 3, 3600)) {
    const t = await issueToken(u.id, 'reset', RESET_MIN);
    later(emails.reset(u.email, u.name, t));
    audit('password_reset_requested', { user: u.id, ip });
  }
  return { status: 204 }; // the same answer whether or not the address has an account
}

async function reset(req, b) {
  await sec.limit('reset-ip:' + clientIp(req), 20, 3600);
  const pw = typeof b.password === 'string' ? b.password : '';
  const pwErr = sec.validPassword(pw);
  if (pwErr) throw bad(pwErr);
  const hash = await sec.hashPassword(pw);
  const tk = await useToken(b.token, 'reset'), uid = tk && tk.user_id;
  if (!uid) audit('password_reset_bad_link', { ip: clientIp(req) });
  need(uid, 400, 'invalid_token', 'This reset link has expired or has already been used. Ask for a new one.');
  /* Opening the link proves the person owns the email, so the address counts as confirmed too. */
  const u = await db.one('update users set password_hash = $2, email_verified_at = coalesce(email_verified_at, now()) where id = $1 returning *', [uid, hash]);
  await sec.endAllSessions(u.id); // logs out every other device, including anyone who knew the old password
  await db.q("update auth_tokens set used_at = now() where user_id = $1 and used_at is null", [u.id]);
  await sec.endSession(req); // drop any session this browser already had, then start a fresh one
  const cookie = await sec.createSession(u.id);
  later(emails.passwordChanged(u.email, u.name));
  audit('password_changed', { user: u.id, ip: clientIp(req), via: 'reset' });
  return { body: { user: await pubUser(u, true) }, headers: { 'Set-Cookie': cookie } };
}

/* ---------------- router ---------------- */
const routes = [];
const route = (method, pattern, fn, opts) => routes.push(Object.assign({ method, keys: pattern, re: new RegExp('^' + pattern.replace(/:\w+/g, '([^/]+)') + '$'), fn }, opts || {}));
const auth = user => { need(user, 401, 'unauthenticated', 'Log in to continue.'); return user; };

route('GET', '/meta', async () => {
  const rows = await db.q("select kind, count(*)::int as c from listings where status = 'live' group by kind");
  const counts = { services: 0, socs: 0, official: 0 }; rows.forEach(r => { counts[r.kind] = r.c; });
  return { body: { counts } };
});
route('GET', '/top', async () => ({ body: await top() }));
route('GET', '/rankings', async c => ({ body: await rankings(c.q) }));
route('GET', '/recommended', async c => ({ body: await recommended(c.q) }));
route('GET', '/promoted', async c => ({ body: await promoted(c.q) }));
route('GET', '/areas', async () => ({ body: { items: Object.keys(AREAS) } }));

route('POST', '/auth/signup', async c => signup(c.req, c.b));
route('POST', '/auth/login', async c => login(c.req, c.b));
route('POST', '/auth/verify', async c => verify(c.req, c.b));
route('POST', '/auth/resend-verification', async c => resendVerification(c.req, c.b));
route('POST', '/auth/forgot', async c => forgot(c.req, c.b));
route('POST', '/auth/reset', async c => reset(c.req, c.b));
route('GET', '/auth/config', async () => ({ body: { turnstileSiteKey: siteKey() } }));
route('POST', '/auth/logout', async c => { await sec.endSession(c.req); if (c.user) audit('logout', { user: c.user.id }); return { status: 204, headers: { 'Set-Cookie': sec.clearCookie() } }; });
route('GET', '/auth/me', async c => ({ body: { user: await pubUser(auth(c.user), true) } }));
route('POST', '/auth/upgrade', async c => {
  const u = await db.one("update users set type = 'business' where id = $1 returning *", [auth(c.user).id]);
  audit('account_type_changed', { user: u.id, to: 'business' });
  return { body: { user: await pubUser(u, true) } };
});

route('GET', '/listings', async c => ({ body: await list(c.q) }));
route('POST', '/listings', async c => createListing(auth(c.user), c.b));
route('GET', '/me/listings', async c => {
  const ls = await db.q(LSEL + ' where l.owner_id = $1 and l.status <> \'removed\' order by l.created_at desc', [auth(c.user).id]);
  const resp = await respTimes(ls.map(l => l.id));
  return { body: { items: ls.map(l => Object.assign(summary(l), { mine: true, avgResponseSeconds: resp.get(l.id) ?? null })) } };
});
/* The owner's side of one listing: read it into the form, save changes, hide it, show it again. */
route('GET', '/me/listings/:id', async c => ({ body: await editView(await ownListing(c.p[0], auth(c.user))) }));
route('POST', '/me/listings/:id', async c => saveListing(auth(c.user), c.p[0], c.b));
route('POST', '/me/listings/:id/hide', async c => hideListing(auth(c.user), c.p[0]));
route('POST', '/me/listings/:id/show', async c => showListing(auth(c.user), c.p[0]));
route('POST', '/me/notices/seen', async c => {
  await db.q('update notices set seen_at = now() where user_id = $1 and seen_at is null', [auth(c.user).id]);
  return { status: 204 };
});
route('GET', '/me/dashboard', async c => ({ body: await dashboard(auth(c.user)) }));
route('GET', '/listings/:id', async c => ({ body: { listing: await detail(await getListing(c.p[0], c.user)) } }));
route('GET', '/listings/:id/reviews', async c => ({ body: await reviews(await getListing(c.p[0], c.user), c.user) }));
route('POST', '/listings/:id/reviews', async c => { const u = auth(c.user); return postReview(await getListing(c.p[0], u), u, c.b); });

route('POST', '/uploads', async c => upload(auth(c.user), c.req), { upload: true });

route('GET', '/unread', async c => {
  const u = auth(c.user);
  const r = await db.one(`select coalesce((select sum(unread_client) from threads where client_id = $1), 0)::int
                               + coalesce((select sum(t.unread_business) from threads t join listings l on l.id = t.listing_id where l.owner_id = $1), 0)::int as count`, [u.id]);
  const out = { count: r.count };
  /* what's waiting for an admin: listings and changes to approve, and open reports */
  if (isAdmin(u)) out.admin = await db.one(`select (select count(*)::int from listings where status = 'pending') as listings, (select count(*)::int from listings l where ${EDITS}) as edits, (select count(*)::int from reports) as reports`);
  return { body: out };
});
route('GET', '/threads', async c => {
  const u = auth(c.user), as = c.q.as === 'business' ? 'business' : 'client';
  let rows;
  if (as === 'business') {
    need(u.type === 'business', 403, 'forbidden', 'This is only for business accounts.');
    const lid = str(c.q.listingId, 80);
    rows = await db.q(THREAD_SEL + " where l.owner_id = $1 and ($2 = '' or t.listing_id = $2)", [u.id, lid]);
  } else rows = await db.q(THREAD_SEL + ' where t.client_id = $1', [u.id]);
  return { body: { items: await threadViews(rows, as) } };
});
route('POST', '/threads', async c => openThread(auth(c.user), c.b));
route('GET', '/threads/:id', async c => {
  const { t, role } = await myThread(c.p[0], auth(c.user));
  return { body: { thread: await threadView(t.id, role), messages: await msgs(t.id) } };
});
route('GET', '/threads/:id/messages', async c => {
  const { t, role } = await myThread(c.p[0], auth(c.user));
  await hereNow(t.id, role);
  const st = await db.one(`select client_read_at, business_read_at,
      (client_typing_at > now() - interval '6 seconds') as client_typing,
      (business_typing_at > now() - interval '6 seconds') as business_typing from threads where id = $1`, [t.id]);
  return { body: Object.assign({ items: await msgs(t.id, c.q.after) }, receipts(st, role)) };
});
/* "typing…": the page sends this every few seconds while you type. It shows for 6 seconds after the last one. */
route('POST', '/threads/:id/typing', async c => {
  const u = auth(c.user), { t, role } = await myThread(c.p[0], u);
  await sec.limit('typing:' + u.id, 40, 60);
  await db.q(role === 'business' ? 'update threads set business_typing_at = now() where id = $1' : 'update threads set client_typing_at = now() where id = $1', [t.id]);
  return { status: 204 };
});
route('POST', '/threads/:id/messages', async c => {
  const u = auth(c.user), { t, role } = await myThread(c.p[0], u), text = str(c.b.text, 500);
  if (!text) throw bad('Write a message first.');
  await sec.limit('msg:' + u.id, 30, 60, 'You are sending messages very fast. Wait a moment.');
  const m = await addMsg(t.id, role === 'business' ? 'business' : 'client', text);
  await bumpUnread(t.id, role === 'business' ? 'client' : 'business');
  /* sending stops your "typing…" and means you've seen everything before it */
  await db.q(role === 'business'
    ? 'update threads set business_typing_at = null, business_read_at = now(), unread_business = 0 where id = $1'
    : 'update threads set client_typing_at = null, client_read_at = now(), unread_client = 0 where id = $1', [t.id]);
  later(role === 'business' ? mailMessage(t, 'client', t.listing_name, null, t.listing_id) : mailMessage(t, 'business', u.name, t.listing_name, t.listing_id));
  return { status: 201, body: { message: msgView(m) } };
});
route('POST', '/threads/:id/read', async c => {
  const { t, role } = await myThread(c.p[0], auth(c.user));
  await db.q(role === 'business' ? 'update threads set unread_business = 0, business_read_at = now() where id = $1' : 'update threads set unread_client = 0, client_read_at = now() where id = $1', [t.id]);
  return { status: 204 };
});
route('POST', '/threads/:id/complete', async c => {
  const { t, role } = await myThread(c.p[0], auth(c.user));
  need(role === 'business', 403, 'forbidden', 'Only the business can mark an appointment complete.');
  const added = await db.one('insert into appointments (user_id, listing_id) values ($1, $2) on conflict do nothing returning user_id', [t.client_id, t.listing_id]);
  if (added) {
    await db.q('update threads set completed = true where id = $1', [t.id]);
    await addMsg(t.id, 'system', t.listing_name + ' marked this appointment complete. You can now leave one review.');
    await bumpUnread(t.id, 'client');
  }
  return { body: { thread: await threadView(t.id, 'business') } };
});
route('POST', '/threads/:id/report', async c => {
  const u = auth(c.user), { t } = await myThread(c.p[0], u);
  await sec.limit('report:' + u.id, 10, 3600);
  const rid = id('rep'), reason = str(c.b.reason, 200);
  await db.q('insert into reports (id, thread_id, reporter_id, reason) values ($1, $2, $3, $4)', [rid, t.id, u.id, reason]);
  audit('report', { user: u.id, thread: t.id, report: rid });
  later(emails.admin('A conversation was reported', [`Report ${rid} on conversation ${t.id} (listing "${t.listing_name}").`, `Reported by user ${u.id}.`, reason ? 'Reason: ' + reason : 'No reason given.', 'See docs/SECURITY.md for how to review it.']));
  return { status: 204 };
});
route('POST', '/threads/:id/late-fee', async c => {
  const { t, role } = await myThread(c.p[0], auth(c.user));
  need(role === 'business', 403, 'forbidden', 'Only the business can add a late fee.');
  const amount = Math.round(parseFloat(c.b.amount) * 100) / 100, minutes = int(c.b.minutes, null, 1, 600);
  if (!(amount > 0 && amount <= 100)) throw bad('Enter a late fee between £1 and £100.');
  const f = await db.one(`insert into late_fees (id, user_id, listing_id, thread_id, amount, minutes) values ($1, $2, $3, $4, $5, $6) returning *`,
    [id('lf'), t.client_id, t.listing_id, t.id, amount, minutes]);
  await addMsg(t.id, 'system', `${t.listing_name} added a late fee of £${amount}${minutes ? ` for arriving ${minutes} minutes late` : ''}. Unpaid late fees show on your profile.`, f.id);
  await bumpUnread(t.id, 'client');
  f.listing_name = t.listing_name;
  return { status: 201, body: { lateFee: feeView(f) } };
});
route('POST', '/late-fees/:id', async c => {
  const u = auth(c.user);
  const f = await db.one(FEE_SEL + ' where f.id = $1 and l.owner_id = $2', [str(c.p[0], 80), u.id]);
  need(f, 404, 'not_found', 'That late fee does not exist.');
  need(['paid', 'waived', 'unpaid'].includes(c.b.status), 400, 'validation_failed', 'Status must be paid, waived or unpaid.');
  await db.q('update late_fees set status = $2 where id = $1', [f.id, c.b.status]);
  f.status = c.b.status;
  return { body: { lateFee: feeView(f) } };
});

route('GET', '/me/profile', async c => ({ body: await profile(auth(c.user), true) }));
route('POST', '/me/profile', async c => {
  const u = auth(c.user), b = c.b;
  const name = b.name === undefined ? u.name : str(b.name, 40), bio = b.bio === undefined ? u.bio : str(b.bio, 300);
  const mail = typeof b.emailMessages === 'boolean' ? b.emailMessages : u.email_messages;
  if (!name) throw bad('Add your name.');
  if (LINKISH.test(name)) throw bad('Use just your name, without links or email addresses.');
  let avatarId = u.avatar_id;
  if (b.avatarId !== undefined) {
    avatarId = str(b.avatarId, 60) || null;
    if (avatarId && !(await ownedUploads([avatarId], u.id))) throw bad('Upload the picture again.');
  }
  const nu = await db.one('update users set name = $2, bio = $3, avatar_id = $4, email_messages = $5 where id = $1 returning *', [u.id, name, bio, avatarId, mail]);
  return { body: await profile(nu, true) };
});
/* Someone else's profile. Businesses' profiles are open to anyone logged in. A student's profile (with their late-fee record)
   is only shown to themselves and to a business they have messaged. */
route('GET', '/users/:id', async c => {
  const me = auth(c.user), uid = str(c.p[0], 80);
  const u = await db.one('select * from users where id = $1 and email_verified_at is not null', [uid]);
  let allowed = u && (u.id === me.id || u.type === 'business');
  if (u && !allowed) allowed = !!(await db.one('select 1 from threads t join listings l on l.id = t.listing_id where t.client_id = $1 and l.owner_id = $2 limit 1', [u.id, me.id]));
  need(allowed, 404, 'not_found', 'That person does not exist.');
  return { body: await profile(u, u.id === me.id) };
});

/* ---------------- your data (UK GDPR) ---------------- */
/* Everything stored about you, as a JSON file. */
route('GET', '/me/export', async c => {
  const u = auth(c.user);
  /* Only from the site's own pages: a link on another site can't start the download. */
  need(!['cross-site', 'same-site'].includes(String(c.req.headers['sec-fetch-site'] || '')), 403, 'forbidden', 'Open this from your profile.');
  await sec.limit('export:' + u.id, 5, 3600, 'You’ve downloaded your data a few times already. Try again later.');
  const listings = await db.q('select * from listings where owner_id = $1 order by created_at', [u.id]);
  const threads = await db.q(`select t.*, l.name as listing_name from threads t join listings l on l.id = t.listing_id
                              where t.client_id = $1 or l.owner_id = $1 order by t.created_at`, [u.id]);
  const messages = threads.length ? await db.q('select id, thread_id, sender, text, created_at from messages where thread_id = any($1::text[]) order by seq', [threads.map(t => t.id)]) : [];
  const out = {
    exportedAt: new Date().toISOString(),
    account: { id: u.id, name: u.name, email: u.email, type: u.type, bio: u.bio, emailsAboutMessages: u.email_messages, createdAt: iso(u.created_at), emailConfirmedAt: iso(u.email_verified_at) },
    pictures: (await db.q('select id, purpose, url, created_at from uploads where owner_id = $1', [u.id])).map(x => ({ id: x.id, purpose: x.purpose, url: x.url, createdAt: iso(x.created_at) })),
    listings: listings.map(l => ({ id: l.id, kind: l.kind, status: l.status, name: l.name, category: l.cat, type: l.sub, area: l.area, description: l.descr, details: l.meta, contact: l.contact, menu: l.menu, policy: l.policy, highlights: l.sections, changesNotLive: l.draft || undefined, createdAt: iso(l.created_at) })),
    reviewsYouWrote: (await db.q('select r.id, r.listing_id, l.name as listing_name, r.rating, r.text, r.created_at from reviews r join listings l on l.id = r.listing_id where r.user_id = $1', [u.id]))
      .map(r => ({ id: r.id, listingId: r.listing_id, listing: r.listing_name, rating: r.rating, text: r.text, createdAt: iso(r.created_at) })),
    conversations: threads.map(t => ({ id: t.id, listing: t.listing_name, youAre: t.client_id === u.id ? 'customer' : 'business', createdAt: iso(t.created_at),
      messages: messages.filter(m => m.thread_id === t.id).map(m => ({ from: m.sender, text: m.text, at: iso(m.created_at) })) })),
    lateFees: (await db.q(FEE_SEL + ' where f.user_id = $1 or l.owner_id = $1 order by f.created_at', [u.id])).map(feeView),
    noticesFromTheBoard: (await db.q('select n.kind, n.text, n.created_at, l.name from notices n join listings l on l.id = n.listing_id where n.user_id = $1 order by n.created_at', [u.id])).map(x => ({ listing: x.name, kind: x.kind, text: x.text, createdAt: iso(x.created_at) })),
    reportsYouMade: (await db.q('select id, thread_id, reason, created_at from reports where reporter_id = $1', [u.id])).map(r => ({ id: r.id, conversation: r.thread_id, reason: r.reason, createdAt: iso(r.created_at) })),
    appointments: (await db.q('select a.listing_id, l.name, a.created_at from appointments a join listings l on l.id = a.listing_id where a.user_id = $1', [u.id])).map(a => ({ listingId: a.listing_id, listing: a.name, completedAt: iso(a.created_at) }))
  };
  audit('data_export', { user: u.id });
  return { body: out, headers: { 'Content-Disposition': 'attachment; filename="the-board-my-data.json"' } };
});
/* Deletes the account and everything that belongs to it. Needs the password again. Reviews you wrote stay on the
   businesses' pages (their ratings depend on them) but no longer show your name. */
route('POST', '/me/delete', async c => {
  const u = auth(c.user), ip = clientIp(c.req);
  await sec.limit('delete:' + u.id, 5, 900, 'Too many tries. Wait 15 minutes and try again.');
  const pw = typeof c.b.password === 'string' ? c.b.password.slice(0, 200) : '';
  if (!(await sec.checkPassword(u.password_hash, pw))) { audit('account_delete_bad_password', { user: u.id, ip }); throw new HttpError(403, 'forbidden', 'That password is wrong.'); }
  const urls = (await db.q('select url from uploads where owner_id = $1', [u.id])).map(x => x.url);
  await db.q("update reviews set author = 'Former member', user_id = null where user_id = $1", [u.id]);
  await db.q('delete from users where id = $1', [u.id]); // removes sessions, listings, conversations, messages, late fees and pictures with it
  later(storage.remove(urls));
  later(emails.accountDeleted(u.email, u.name));
  audit('account_deleted', { user: u.id, ip });
  return { status: 204, headers: { 'Set-Cookie': sec.clearCookie() } };
});

/* ---------------- admin: approve listings, read reports ---------------- */
/* Anyone else gets a plain 404, so the admin area doesn't advertise itself. */
const admin = user => { need(isAdmin(user), 404, 'not_found', 'No such endpoint.'); return user; };
route('GET', '/admin/queue', async c => {
  admin(c.user);
  const pending = await db.q(LSEL + " where l.status = 'pending' order by l.created_at", []);
  const edits = await db.q(LSEL + ` where ${EDITS} order by l.created_at`);
  const owners = {};
  for (const id of [...new Set(pending.concat(edits).map(l => l.owner_id).filter(Boolean))]) {
    const o = await db.one('select id, name, email from users where id = $1', [id]);
    if (o) owners[id] = { name: o.name, email: o.email };
  }
  const reports = await db.q(`select r.id, r.reason, r.created_at, r.thread_id, l.id as listing_id, l.name as listing_name, u.name as reporter_name
      from reports r left join threads t on t.id = r.thread_id left join listings l on l.id = t.listing_id
      left join users u on u.id = r.reporter_id order by r.created_at desc limit 50`);
  const live = await db.one("select count(*)::int as c from listings where status = 'live' and example = false");
  return { body: {
    pending: pending.map(l => Object.assign(summary(l), { rev: l.rev, createdAt: iso(l.created_at), owner: owners[l.owner_id] || null })),
    edits: edits.map(l => Object.assign(summary(l), { changed: changedIn(l), owner: owners[l.owner_id] || null })),
    reports: reports.map(r => ({ id: r.id, reason: r.reason, createdAt: iso(r.created_at), threadId: r.thread_id, listingId: r.listing_id, listingName: r.listing_name, reporterName: r.reporter_name })),
    liveCount: live.c
  } };
});
route('GET', '/admin/reports/:id', async c => {
  admin(c.user);
  const r = await db.one('select thread_id from reports where id = $1', [str(c.p[0], 60)]);
  need(r, 404, 'not_found', 'That report does not exist.');
  const msgs = await db.q(`select m.sender, m.text, m.created_at from messages m where m.thread_id = $1 order by m.seq desc limit 40`, [r.thread_id]);
  audit('admin_read_report', { user: c.user.id, report: c.p[0] });
  return { body: { messages: msgs.reverse().map(m => ({ from: m.sender, text: m.text, createdAt: iso(m.created_at) })) } };
});
/* Which parts of a listing the waiting changes touch. */
const changedIn = l => Object.keys(CONTENT).filter(k => !same(contentOf(l)[k], contentOf(l.draft)[k])).map(k => ({ descr: 'desc', avatar_id: 'avatar', banner_id: 'banner', photo_ids: 'photos' }[k] || k));
/* Everything on one listing plus who sent it, for the admin review page. */
route('GET', '/admin/listings/:id', async c => {
  admin(c.user);
  const l = await getListing(c.p[0], c.user);
  const o = l.owner_id ? await db.one('select name, email from users where id = $1', [l.owner_id]) : null;
  const edit = changesOf(l) === 'waiting' ? { changed: changedIn(l), before: await formView(contentOf(l)), after: await formView(contentOf(l.draft)) } : null;
  return { body: { listing: Object.assign(await detail(l), { rev: l.rev, edit, createdAt: iso(l.created_at), owner: o ? { name: o.name, email: o.email } : null, notices: await noticesFor('n.listing_id', l.id) }) } };
});
/* Every live or taken-down page (taken down also lists ones their owner has hidden), newest first, with a name / owner search. */
route('GET', '/admin/listings', async c => {
  admin(c.user);
  const status = c.q.status === 'removed' ? 'removed' : 'live', term = str(c.q.q, 80).toLowerCase();
  const rows = await db.q(`select x.*, o.name as o_name, o.email as o_email,
      (select count(*)::int from notices w where w.listing_id = x.id and w.kind = 'warning') as warnings
    from (${LSEL} where l.status = $1 or ($1 = 'removed' and l.status = 'closed')) x left join users o on o.id = x.owner_id
    where $2 = '' or position($2 in lower(x.name)) > 0 or position($2 in lower(coalesce(o.name, '') || ' ' || coalesce(o.email, ''))) > 0
    order by x.example, x.created_at desc limit 51`, [status, term]);
  return { body: { more: rows.length > 50, items: rows.slice(0, 50).map(l => Object.assign(summary(l), { createdAt: iso(l.created_at), warnings: l.warnings, owner: l.owner_id ? { name: l.o_name, email: l.o_email } : null })) } };
});
route('POST', '/admin/listings/:id/warn', async c => {
  const u = admin(c.user), l = await getListing(c.p[0], c.user), text = str(c.b.text, 500);
  if (!text) throw bad('Write what the owner needs to fix.');
  if (!l.owner_id) throw bad('This is an example listing, so there is nobody to warn.');
  await notify(l, 'warning', text);
  audit('admin_warning', { user: u.id, listing: l.id });
  return { status: 201, body: { notices: await noticesFor('n.listing_id', l.id) } };
});
const CHANGED_SINCE = 'The owner changed this after you opened it. Look at the new version first.';
/* Approve or turn down the changes an owner made to a page that is already live. */
route('POST', '/admin/listings/:id/changes', async c => {
  const u = admin(c.user), l = await getListing(c.p[0], c.user), approve = c.b.approve === true, reason = str(c.b.reason, 500);
  need(changesOf(l) === 'waiting', 409, 'conflict', 'There are no changes waiting on this page.');
  need(c.b.rev === l.rev, 409, 'conflict', CHANGED_SINCE);
  if (!approve && !reason) throw bad('Give a reason. The owner will see it.');
  /* turned down: the page stays as it was, and the owner keeps their version to fix and send again */
  const set = approve ? setContent(contentOf(l.draft), 5) : { sql: '', args: [] };
  const ok = await db.one(`update listings set rev = $2, draft = $3::jsonb${approve ? ', ' + set.sql : ''} where id = $1 and rev = $4 returning id`,
    [l.id, id('rv'), approve ? null : JSON.stringify(Object.assign({}, l.draft, { declined: true })), l.rev, ...set.args]);
  need(ok, 409, 'conflict', CHANGED_SINCE);
  await notify(l, approve ? 'edit_approved' : 'edit_declined', approve ? '' : reason);
  audit('admin_listing_changes', { user: u.id, listing: l.id, approve });
  return { body: { id: l.id, approved: approve } };
});
route('POST', '/admin/listings/:id', async c => {
  const u = admin(c.user), lid = str(c.p[0], 80);
  const status = str(c.b.status, 10);
  need(['live', 'removed', 'pending'].includes(status), 400, 'validation_failed', 'status must be live, removed or pending.');
  const l = await db.one('select id, name, owner_id, status, rev from listings where id = $1', [lid]);
  need(l, 404, 'not_found', 'That listing does not exist.');
  const reason = str(c.b.reason, 500), changed = l.status !== status;
  if (status === 'removed' && changed && !reason) throw bad('Give a reason. The owner will see it.');
  need(l.status !== 'closed' || status === 'removed', 400, 'validation_failed', 'The owner has hidden this page, so only they can show it again.');
  /* rev: the version the admin was looking at. If the owner has changed it since, nothing is approved. */
  need(c.b.rev === undefined || (c.b.rev || null) === l.rev, 409, 'conflict', CHANGED_SINCE);
  const sets = ['status = $2'], args = [lid, status, l.rev, l.status];
  if (typeof c.b.promoted === 'boolean') { sets.push('promoted = $5'); args.push(c.b.promoted); }
  need(await db.one(`update listings set ${sets.join(', ')} where id = $1 and rev is not distinct from $3 and status = $4 returning id`, args), 409, 'conflict', CHANGED_SINCE);
  if (changed && status === 'removed') await notify(l, l.status === 'pending' ? 'declined' : 'takedown', reason);
  if (changed && status === 'live' && l.status === 'removed') await notify(l, 'restored', '');
  if (changed && status === 'live' && l.status === 'pending') await notify(l, 'approved', '');
  audit('admin_listing_status', { user: u.id, listing: lid, status, promoted: c.b.promoted });
  return { body: { id: lid, status } };
});
/* Test data: add or remove the example businesses (labelled Example, made-up reviews) for trying the site before launch. */
route('GET', '/admin/examples', async c => {
  admin(c.user);
  const r = await db.one('select count(*)::int as c from listings where example = true');
  return { body: { count: r.c } };
});
route('POST', '/admin/examples', async c => {
  const u = admin(c.user), { seed, removeExamples } = require('./seed');
  const action = str(c.b.action, 10);
  need(['add', 'remove'].includes(action), 400, 'validation_failed', 'action must be add or remove.');
  const out = action === 'add' ? await seed({ testData: true }) : await removeExamples();
  audit('admin_examples', { user: u.id, action });
  const r = await db.one('select count(*)::int as c from listings where example = true');
  return { body: Object.assign(out, { count: r.c }) };
});
route('POST', '/admin/reports/:id/close', async c => {
  const u = admin(c.user);
  await db.q('delete from reports where id = $1', [str(c.p[0], 60)]);
  audit('admin_report_closed', { user: u.id, report: c.p[0] });
  return { status: 204 };
});

/* Pictures uploaded but never used (for example a listing form that was abandoned) are removed after two days. */
async function cleanUploads() {
  if (Math.random() > 0.02) return;
  const old = await db.q(`select id, url from uploads u where created_at < now() - interval '2 days'
      and not exists (select 1 from users where avatar_id = u.id)
      and not exists (select 1 from listings l where l.avatar_id = u.id or l.banner_id = u.id or l.photo_ids ? u.id or position(u.id in coalesce(l.draft::text, '')) > 0) limit 50`);
  if (!old.length) return;
  await db.q('delete from uploads where id = any($1::text[])', [old.map(x => x.id)]);
  await storage.remove(old.map(x => x.url));
}

/* ---------------- entry point ---------------- */
async function handler(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const q = {};
    for (const [k, v] of url.searchParams) q[k] = v;
    /* On Vercel the rewrite in vercel.json passes the path as ?__path=; locally the URL is used as is. */
    let path = url.pathname.startsWith('/api/v1/') || url.pathname === '/api/v1' ? url.pathname.slice('/api/v1'.length) : '/' + String(q.__path || '');
    delete q.__path;
    path = '/' + path.split('/').filter(Boolean).join('/');

    floodCheck(clientIp(req));
    checkOrigin(req);
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    let match = null, p = null, pathExists = false;
    for (const r of routes) {
      const m = r.re.exec(path);
      if (!m) continue;
      pathExists = true;
      if (r.method === method) { match = r; p = m.slice(1).map(x => { try { return decodeURIComponent(x); } catch (_) { return ''; } }); break; }
    }
    if (!match) throw new HttpError(pathExists ? 405 : 404, pathExists ? 'method_not_allowed' : 'not_found', 'No such endpoint.');

    sec.sweep().catch(() => {});
    later(cleanUploads());
    const user = await sec.sessionUser(req);
    const b = method === 'POST' && !match.upload ? await jsonBody(req) : {};
    const out = await match.fn({ req, q, p, b, user });
    send(res, out.status || 200, out.body === undefined ? null : out.body, out.headers);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: { code: e.code, message: e.message, fields: e.fields } });
    console.error('[api]', e && e.stack || e);
    send(res, 500, { error: { code: 'server_error', message: 'Something went wrong on our side. Try again.' } });
  }
}

module.exports = { handler };
