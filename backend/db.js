/* Database access.
 * Production / Vercel: Postgres (Neon) through APP_DATABASE_URL (limited account) or DATABASE_URL.
 * Local development: PGlite, a real Postgres that runs inside Node and saves to .data/pglite (no install).
 * Every query uses $1, $2 ... parameters. Never build SQL by joining strings with user input. */
const fs = require('fs');
const path = require('path');

const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
let impl = null, readyP = null;

function make() {
  /* APP_DATABASE_URL: the limited account the site runs as (Neon manages DATABASE_URL, the owner account, itself). */
  const url = process.env.APP_DATABASE_URL || process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (url) {
    const { Pool } = require('pg');
    /* Always encrypt and check the database's certificate, except for a database on this computer. */
    const u = new URL(url), local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname);
    u.searchParams.delete('sslmode'); // replaced by the explicit setting below
    const pool = new Pool({ connectionString: u.toString(), ssl: local ? false : { rejectUnauthorized: true },
      max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 8000 });
    pool.on('error', e => console.error('[db] pool error', e.message));
    return { kind: 'pg', query: (t, p) => pool.query(t, p), exec: t => pool.query(t), close: () => pool.end() };
  }
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') throw new Error('DATABASE_URL is not set. Connect a Postgres database (Neon) to this Vercel project.');
  const { PGlite } = require('@electric-sql/pglite');
  const dir = process.env.PGLITE_DIR || path.join(__dirname, '..', '.data', 'pglite');
  if (dir !== 'memory') fs.mkdirSync(dir, { recursive: true }); // first run: create .data/pglite
  const db = dir === 'memory' ? new PGlite() : new PGlite(dir);
  return { kind: 'pglite', query: (t, p) => db.query(t, p), exec: t => db.exec(t), close: () => db.close() };
}

async function ready() {
  /* DB_MIGRATE=off: the tables are made by `npm run migrate` with an owner account, so the site itself can run
     as a database user that can't create or drop tables (see docs/SECURITY.md). */
  if (!readyP) { impl = make(); readyP = (process.env.DB_MIGRATE === 'off' ? Promise.resolve() : impl.exec(SCHEMA)).catch(e => { readyP = null; throw e; }); }
  await readyP;
  return impl;
}

/* rows */
async function q(text, params) { const db = await ready(); return (await db.query(text, params || [])).rows; }
/* first row or null */
async function one(text, params) { return (await q(text, params))[0] || null; }
async function close() { if (impl) { await impl.close(); impl = null; readyP = null; } }

module.exports = { q, one, ready, close, SCHEMA };
