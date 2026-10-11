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
5. Optional: `NODEJS_HELPERS` = `0` (the backend reads requests itself and doesn't need Vercel's helpers), `LISTING_APPROVAL` = `1` to hold new listings for approval.
6. **Example listings (optional).** On your computer, put the database's connection string in `.env.local` as `DATABASE_URL=...` (Vercel → Storage → your database → `.env.local` tab), run `npm run seed`, then remove that line again. Demo accounts are never created in a real database.

Then push. Every push to `ui-rework` makes a Preview deployment with its own link; merging into `main` updates the live site. If Preview uses the same `DATABASE_URL` as Production, test sign-ups land in the real database, so in the Neon integration settings you can turn on a separate database branch per preview.

`vercel.json` already sets the build (only the public files are published, never `backend/` or `server/`), sends `/api/v1/*` to the API, and adds the security headers (Content-Security-Policy, HSTS, no framing, and so on).

## How it's kept safe

- Passwords are hashed with argon2id. Wrong email and wrong password get the same reply and take the same time.
- Sessions live in an `HttpOnly`, `Secure`, `SameSite` cookie that page scripts can't read. Only a hash of it is stored. Changes must come from the site's own pages (Origin check).
- New accounts must confirm their email. Confirmation and reset links work once, expire (24 hours / 30 minutes), are stored only as hashes, and travel after the `#` so they never reach server logs. Sign-up and "forgot password" give the same answer whether or not an email is registered.
- Resetting a password logs out every device and emails the owner.
- Login, sign-up, reset, messages, uploads and reports are rate-limited.
- Every permission is checked on the server: your listing, your conversation, your late fee, reviews only after a completed appointment.
- All database queries are parameterised.
- Pictures are decoded and re-encoded on the server, which strips metadata such as GPS location.
- Emails are never shown to other users. A student's profile is only visible to businesses they have messaged.
- Your location is used in the browser to sort by distance and is never stored.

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

## Still to build

Download-my-data and delete-my-account (UK GDPR), a privacy policy page, an admin screen for approving listings and handling reports, editing and deleting a listing, notifications.
