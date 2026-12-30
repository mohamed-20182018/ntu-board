/* Example content for an empty database.
 *
 *   npm run seed            adds the example listings (marked "Example" on the site) if there are no listings yet
 *
 * Locally (no DATABASE_URL) it also adds demo accounts so you can try both sides of the site:
 *   owner@demo.test / demo1234   business account that owns "Fade Theory"
 *   maya@demo.test  / demo1234   student account
 * Demo accounts are never created in a real database (when DATABASE_URL is set). */
const db = require('./db');
const { hashPassword } = require('./security');
const { id } = require('./util');
const SEED = require('../js/seed.js');

const DAY = 86400000;

/* Placeholder pictures (img/examples/) for example listings: photos, profile picture and cover.
   Each is only filled in if it's missing, so this also fixes up a database seeded before they existed. */
async function addExamplePhotos() {
  const up = (id, purpose, url) => db.q('insert into uploads (id, owner_id, purpose, url) values ($1, null, $2, $3) on conflict do nothing', [id, purpose, url]);
  for (const x of SEED.services || []) {
    const l = await db.one('select photo_ids, avatar_id, banner_id from listings where id = $1 and example = true', [x.id]);
    if (!l) continue;
    const photos = x.photos || [];
    if (photos.length && !(l.photo_ids || []).length) {
      const ids = photos.map((_, i) => 'up_ex_' + x.id + '_' + i);
      for (let i = 0; i < ids.length; i++) await up(ids[i], 'photo', photos[i]);
      await db.q('update listings set photo_ids = $2::jsonb where id = $1', [x.id, JSON.stringify(ids)]);
    }
    if (x.avatar && !l.avatar_id) { const id = 'up_ex_' + x.id + '_av'; await up(id, 'avatar', x.avatar); await db.q('update listings set avatar_id = $2 where id = $1', [x.id, id]); }
    if (x.banner && !l.banner_id) { const id = 'up_ex_' + x.id + '_bn'; await up(id, 'banner', x.banner); await db.q('update listings set banner_id = $2 where id = $1', [x.id, id]); }
  }
}

async function seed(opts) {
  opts = opts || {};
  /* The example listings come with made-up reviews. Showing those to real students would be fake reviews
     (banned under the UK's DMCC Act 2024), so they are only ever added to a local database. */
  /* opts.testData: an admin added them on purpose from the Admin page ("Test data"), before launch, to try the
     site out. They stay labelled Example and are removed with removeExamples(). Demo accounts are never made then. */
  const real = !!(process.env.APP_DATABASE_URL || process.env.DATABASE_URL || process.env.POSTGRES_URL);
  if (real && !opts.testData) {
    throw new Error('Example listings (with made-up reviews) are only for local testing and are never added to a real database.');
  }
  const demo = opts.testData ? false : (opts.demo !== undefined ? opts.demo : !real);
  if (opts.testData) {
    const ex = await db.one('select count(*)::int as c from listings where example = true');
    if (ex.c > 0) { await addExamplePhotos(); return { skipped: true }; }
  } else {
    const have = await db.one('select count(*)::int as c from listings');
    if (have.c > 0) { await addExamplePhotos(); return { skipped: true }; }
  }
  const now = Date.now();
  const at = ms => new Date(now - ms).toISOString();

  let ownerId = null;
  const users = {};
  if (demo) {
    const pw = await hashPassword('demo1234');
    const mk = async (key, name, email, type, bio) => {
      users[key] = 'u_demo_' + key;
      await db.q(`insert into users (id, email, name, type, password_hash, bio, email_verified_at, created_at)
                  values ($1, $2, $3, $4, $5, $6, now(), $7) on conflict do nothing`, [users[key], email, name, type, pw, bio || '', at(90 * DAY)]);
    };
    await mk('owner', 'Demo Owner', 'owner@demo.test', 'business');
    await mk('maya', 'Maya Q.', 'maya@demo.test', 'student', 'Second year, always booking for my brother too.');
    await mk('jaden', 'Jaden M.', 'jaden@demo.test', 'student', 'Fresh cut every two weeks.');
    await mk('sam', 'Sam L.', 'sam@demo.test', 'student');
    ownerId = users.owner;
  }

  let order = 0;
  for (const kind of ['services', 'socs']) {
    for (const x of SEED[kind] || []) {
      const owner = demo && x.name === 'Fade Theory' ? ownerId : null;
      await db.q(`insert into listings (id, kind, owner_id, status, name, cat, sub, area, descr, meta, contact, menu, policy, sections, promoted, example, created_at)
                  values ($1, $2, $3, 'live', $4, $5, $6, $7, $8, $9::jsonb, $10, $11::jsonb, $12, $13::jsonb, $14, true, $15)`,
        [x.id, kind, owner, x.name, x.cat, x.sub || null, x.area || null, x.desc, JSON.stringify(x.meta || []), x.contact,
          JSON.stringify(x.menu || []), x.policy || null, JSON.stringify(x.sections || []), !!x.promoted, at((1000 - order++) * 1000)]);
      let i = 0;
      for (const r of x.reviews || []) {
        await db.q('insert into reviews (id, listing_id, user_id, author, rating, text, verified, example, created_at) values ($1, $2, null, $3, $4, $5, true, true, $6)',
          [id('r'), x.id, r.author, r.rating, r.text, at(r.ageDays * DAY + i++ * 3600000)]);
      }
    }
  }
  await addExamplePhotos();

  if (demo) {
    const fade = 'svc_fade-theory', mins = m => at(m * 60000);
    const th = async (tid, uid, msgs, unreadBiz, completed) => {
      await db.q(`insert into threads (id, listing_id, client_id, completed, unread_business, created_at, client_read_at, business_read_at)
                  values ($1, $2, $3, $4, $5, $6, now(), case when $5 = 0 then now() end)`, [tid, fade, uid, !!completed, unreadBiz, msgs[0].at]);
      for (const m of msgs) await db.q('insert into messages (id, thread_id, sender, text, created_at) values ($1, $2, $3, $4, $5)', [id('m'), tid, m.f, m.t, m.at]);
    };
    await th('th_seed1', users.maya, [{ f: 'client', t: 'Do you do fades on longer hair? Booking for my brother.', at: mins(95) }], 1);
    await th('th_seed2', users.jaden, [{ f: 'client', t: 'Can I move my appointment to Sunday?', at: mins(1700) }, { f: 'business', t: 'Sunday 1pm works. See you then.', at: mins(1680) }], 0, true);
    await th('th_seed3', users.sam, [{ f: 'client', t: 'What do you charge for a taper and beard trim?', at: mins(3000) }, { f: 'business', t: 'Taper £25 plus £5 for the beard trim, so £30.', at: mins(2988) }], 0);
    await db.q('insert into appointments (user_id, listing_id, created_at) values ($1, $2, $3)', [users.jaden, fade, mins(2000)]);
    await db.q("insert into late_fees (id, user_id, listing_id, thread_id, amount, minutes, status, created_at) values ('lf_seed1', $1, $2, 'th_seed2', 5, 12, 'paid', $3)", [users.jaden, fade, mins(1990)]);
    await db.q("insert into late_fees (id, user_id, listing_id, thread_id, amount, minutes, status, created_at) values ('lf_seed2', $1, $2, 'th_seed1', 10, 18, 'unpaid', $3)", [users.maya, fade, mins(20000)]);
  }
  return { skipped: false, demo };
}

/* Removes every example listing (with its reviews, chats and pictures) and nothing else. */
async function removeExamples() {
  const r = await db.q('delete from listings where example = true returning id');
  await db.q("delete from uploads where id like 'up_ex_%'");
  return { removed: r.length };
}

module.exports = { seed, removeExamples };

if (require.main === module) {
  seed().then(async r => {
    console.log(r.skipped ? 'The database already has listings, so nothing was added.' : `Added the example listings${r.demo ? ' and demo accounts (owner@demo.test / demo1234, maya@demo.test / demo1234)' : ''}.`);
    await db.close();
  }).catch(async e => { console.error(e.message); await db.close(); process.exit(1); });
}
