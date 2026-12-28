/* Creates or updates the database tables. Safe to run more than once.
     npm run migrate
   Uses MIGRATE_DATABASE_URL if set (an owner account), otherwise DATABASE_URL. Run it from your computer with the
   owner connection string, then let the site use a limited account with DB_MIGRATE=off (see docs/SECURITY.md). */
if (process.env.MIGRATE_DATABASE_URL) process.env.DATABASE_URL = process.env.MIGRATE_DATABASE_URL;
delete process.env.APP_DATABASE_URL; // the migration runs as the owner, never the limited account
delete process.env.DB_MIGRATE;
const db = require('../backend/db');
db.ready().then(async () => { console.log('Tables are up to date.'); await db.close(); })
  .catch(async e => { console.error('Migration failed:', e.message); await db.close(); process.exit(1); });
