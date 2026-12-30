# the Board

Student businesses and societies in one place. A static front end (plain HTML, CSS and JavaScript) plus a Node backend that runs as one Vercel function, with Postgres (Neon), Vercel Blob for pictures and Resend for email.

## Run it on your computer

Needs Node 22 (`node -v`).

```
npm install
npm run dev        # http://localhost:8787
```

- Uses a real Postgres database that runs inside Node and is saved in `.data/pglite`. Nothing else to install. Delete `.data/` to start again.
- Emails aren't sent: they are printed in the terminal. Click the link there to confirm an account or reset a password.
- Example listings and two demo accounts are added the first time: `owner@demo.test` / `demo1234` (business, owns Fade Theory) and `maya@demo.test` / `demo1234` (student).
- Pages reload by themselves when you change a file; the server restarts when you change its code.

Other commands:

```
npm test           # backend tests: sign-up, confirm, reset, permissions, uploads, security checks
npm run dev:mock   # the old fake backend (no database), for front-end-only work
npm run migrate    # create or update tables in a real database (see docs/SECURITY.md)
```

## Put it live on Vercel

Do these once in the Vercel dashboard for this project. Secrets only ever go in Vercel's Environment Variables, never in the code or on GitHub.

1. **Database.** Storage → Create → Neon (Postgres) → connect it to this project. This sets `DATABASE_URL` for you. The tables are created automatically on the first request.
2. **Pictures.** Storage → Create → Blob → connect it. This sets `BLOB_READ_WRITE_TOKEN`.
3. **Email.** Make an account at resend.com, add and verify your domain (Resend shows the DNS records to add), create an API key, then in Vercel → Settings → Environment Variables add:
   - `RESEND_API_KEY` = the key
   - `EMAIL_FROM` = `the Board <no-reply@yourdomain.com>` (must be on the domain you verified)
   Without a verified domain Resend only delivers to your own address, which is fine for testing.
4. **Site address.** Add `APP_URL` = your live address, for example `https://theboard.vercel.app` (Production only). Email links use it.
5. **Security extras** (see `docs/SECURITY.md` for the steps):
   - `ADMIN_EMAIL` for report alerts.
   - `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` for the "I'm human" check.
   - A limited database user with `DB_MIGRATE=off`.
   - Spend limits, preview protection and the email DNS records.
   - Optional: `NODEJS_HELPERS=0`, and `LISTING_APPROVAL=1` to hold new listings for approval.
6. **Legal pages.** Fill in every highlighted `[…]` on `privacy.html` and `terms.html` before going live.

Example listings are never added to the live database. Their reviews are made up, and showing them to real students would count as fake reviews. The site starts empty, so the first real businesses fill it.

Then push. Every push to `ui-rework` makes a Preview deployment with its own link; merging into `main` updates the live site. If Preview uses the same `DATABASE_URL` as Production, test sign-ups land in the real database, so in the Neon integration settings you can turn on a separate database branch per preview.

`vercel.json` already sets the build (only the public files are published, never `backend/` or `server/`), sends `/api/v1/*` to the API, and adds the security headers (Content-Security-Policy, HSTS, no framing, and so on).

## How it's kept safe

See [`docs/SECURITY.md`](docs/SECURITY.md) for what the code does, what you must set up in the dashboards, how to handle reports and incidents, and the monthly checks.

## Files

| Where | What |
|---|---|
| `index.html`, `how-it-works.html`, `messages.html`, `profile.html` | Pages |
| `verify.html`, `reset.html` | Where the email links land (`js/ui-account.js`) |
| `css/styles.css` | All styling |
| `js/config.js` | Front-end settings (`http` = real backend, `mock` = in-browser demo) |
| `js/api.js` | Every network call goes through `API` here |
| `js/ui-*.js`, `js/main.js` | The screens |
| `js/mock-backend.js`, `js/seed.js` | Demo backend and example data |
| `api/index.js` | Vercel entry point |
| `backend/app.js` | Every API route and its permission checks |
| `backend/security.js` | Passwords, sessions, rate limits |
| `backend/http.js` | Request reading, cookies, Origin check, reply headers |
| `backend/email.js` | Emails (Resend) |
| `backend/storage.js` | Picture checks and storage (Vercel Blob) |
| `backend/db.js`, `backend/schema.sql` | Database connection and tables |
| `backend/seed.js` | Example content |
| `server/dev.js` | Local server with the real backend |
| `test/` | Backend tests |
| `docs/API.md` | The API contract |
| `docs/SECURITY.md` | Security set-up, incident plan, monthly checks |
| `privacy.html`, `terms.html` | Privacy notice (with cookies) and terms of use |
| `fonts/` | Self-hosted fonts (SIL Open Font License) |

## Still to build

An admin screen for approving listings and handling reports (for now, use the SQL in docs/SECURITY.md), editing and deleting a listing, notifications, two-factor login.
