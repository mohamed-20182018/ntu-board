/* Database access.
 * Production / Vercel: Postgres (Neon) through DATABASE_URL.
 * Local development: PGlite, a real Postgres that runs inside Node and saves to .data/pglite (no install).
 * Every query uses $1, $2 ... parameters. Never build SQL by joining strings with user input. */
const fs = require('fs');
const path = require('path');

const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
let impl = null, readyP = null;

function make() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (url) {
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 8000 });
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
  if (!readyP) { impl = make(); readyP = impl.exec(SCHEMA).catch(e => { readyP = null; throw e; }); }
  await readyP;
  return impl;
}

/* rows */
async function q(text, params) { const db = await ready(); return (await db.query(text, params || [])).rows; }
/* first row or null */
async function one(text, params) { return (await q(text, params))[0] || null; }
async function close() { if (impl) { await impl.close(); impl = null; readyP = null; } }

module.exports = { q, one, ready, close };
