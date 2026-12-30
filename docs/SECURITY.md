# Security and operations

How the Board is protected, what the owner has to set up, how to handle problems, and what to check regularly.

For the Supabase-backed live site on `main`, see `SECURITY-SUPABASE.md`.

## What the code already does

| Area | How |
|---|---|
| Passwords | argon2id (19 MiB, 2 passes). The 70 or so most common passwords are refused, and so is your email as your password. |
| Login | One reply for a wrong email or a wrong password, taking the same time either way. 8 tries per email and 100 per connection every 15 minutes. |
| Sessions | Random 256-bit token in an `HttpOnly`, `Secure`, `SameSite=Lax`, `__Host-` cookie. Only its hash is stored. Lasts 30 days. Logout ends it on the server. A password reset ends every session. |
| Email links | Confirm-email (24 h) and reset (30 min) links are random, used once, stored as hashes, and sent after the `#` so they never appear in server logs. |
| No account fishing | Sign-up, forgot password and resend all answer the same way whether or not an email is registered. |
| Bots | Cloudflare Turnstile on sign-up and forgot password, when the keys are set. Database-backed rate limits on every sensitive action, plus a 600 requests per minute per IP limit on the whole API. |
| Permissions | Checked on the server for every request: your listing, your conversation, your late fee, reviews only after a completed appointment. Other people's conversations and private profiles return 404. |
| Input | Every field is length-capped and cleaned on the server (control, invisible and text-direction characters removed). Names can't contain links. All SQL uses parameters. |
| Uploads | Max 4 MB. The picture is decoded and re-saved as WebP at a fixed size, which removes metadata such as GPS. The upload is stored under a random name and can only be used by the person who uploaded it. Unused uploads are deleted after 2 days. |
| Browser | Strict Content-Security-Policy (no outside scripts except Cloudflare's check), HSTS, no framing, `nosniff`, `Referrer-Policy`, `Permissions-Policy`. No CORS, so other sites can't read the API. Every POST must come from the site's own pages (Origin check). |
| Privacy | No analytics, no third-party fonts. Location is rounded to about 1 km and never stored. Users can download their data and delete their account from their profile. |
| Logs | Security events go to the server log as one JSON line each (search Vercel Logs for `"audit"`): `login`, `login_failed`, `signup`, `email_verified`, `password_reset_requested`, `password_changed`, `account_type_changed`, `listing_create`, `report`, `data_export`, `account_deleted`, `rate_limited`. Logs contain user ids and shortened hashes of IP addresses and emails, never passwords, tokens or raw emails. |

## Set-up the owner must do (in dashboards)

1. **Vercel → Settings → Environment Variables** (Production and Preview):
   - `DATABASE_URL`, set by the Neon integration
   - `BLOB_READ_WRITE_TOKEN`, set by the Blob integration
   - `RESEND_API_KEY` and `EMAIL_FROM` (an address on your verified domain)
   - `APP_URL`, your live address
   - `ADMIN_EMAIL`, where report alerts go
   - `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`, from Cloudflare → Turnstile → Add widget, with your domain as the hostname
   None of these is ever sent to the browser except the Turnstile *site* key, which is meant to be public.
2. **Least-privilege database user.** In the Neon console → SQL Editor, run this as the owner:
   ```sql
   create role board_app login password 'a-long-random-password';
   grant usage on schema public to board_app;
   grant select, insert, update, delete on all tables in schema public to board_app;
   grant usage, select on all sequences in schema public to board_app;
   alter default privileges in schema public grant select, insert, update, delete on tables to board_app;
   alter default privileges in schema public grant usage, select on sequences to board_app;
   ```
   Then on your computer run `MIGRATE_DATABASE_URL="<owner connection string>" npm run migrate` once, and again after every deploy that changes `backend/schema.sql`. In Vercel set `DATABASE_URL` to the `board_app` connection string and add `DB_MIGRATE=off`. The site can then read and write rows but can't drop or change tables.
3. **Region.** Create the Neon database in **London (aws-eu-west-2)**. Functions already run in London (`vercel.json` → `regions`).
4. **Spend limits.**
   - Vercel → Settings → Billing → Spend Management (on Pro). On Hobby the free limits stop usage.
   - Neon → Billing: keep the free plan or set a limit.
   - Resend: free plan caps sending.
   - Blob: watch usage in Vercel Storage.
5. **Email domain.** Add the SPF, DKIM and DMARC records Resend shows, so account emails aren't marked as spam or faked.
6. **Previews.** Vercel → Settings → Deployment Protection: keep Vercel Authentication on for Preview. In the Neon integration, turn on "Create a database branch for each preview" so previews never touch real data.
7. **Backups.** Neon keeps a restore history (Settings → Storage → history retention). Once, restore a branch to a past time to check it works.
8. **Alerts.**
   - Vercel → Observability: set an alert on 5xx errors.
   - Optional: add a Log Drain, and alert on many `login_failed` or `rate_limited` lines.
9. **Legal pages.** Fill in every highlighted `[…]` on `privacy.html` and `terms.html`: your name, contact email, database region, log retention, backup window and minimum age.

## Handling a report

Report alerts arrive at `ADMIN_EMAIL` with the report id and conversation id. In the Neon SQL Editor:

```sql
select * from reports order by created_at desc limit 20;
select sender, text, created_at from messages where thread_id = 'th_…' order by seq;
-- hide a listing:
update listings set status = 'removed' where id = 'lst_…';
-- stop an account logging in (logs it out everywhere; they could still use "forgot password"):
delete from sessions where user_id = 'u_…';
update users set password_hash = 'blocked' where id = 'u_…';
-- remove an account and everything it posted, for good:
delete from users where id = 'u_…';
```

To approve a listing when `LISTING_APPROVAL=1`: `update listings set status = 'live' where id = 'lst_…';`

## If something goes wrong (incident plan)

1. **Stop the damage:** roll back with Vercel → Deployments → an earlier deployment → Instant Rollback, or block traffic with Vercel → Firewall → add a custom rule that denies `/api/*` (or everything) until it's fixed.
2. **A secret has leaked** (key pasted somewhere, laptop lost):
   - Resend: create a new API key, update it in Vercel, delete the old one.
   - Blob: Storage → Blob → rotate the token.
   - Neon: reset the role's password, update `DATABASE_URL`.
   - Turnstile: rotate the secret.
   - Then redeploy.
3. **Log everyone out:** `delete from sessions;` in Neon.
4. **Find out what happened:** search Vercel Logs for `"audit"` around the time.
5. **Personal data was exposed:** if it's likely to harm people, report it to the ICO within 72 hours (ico.org.uk/for-organisations/report-a-breach) and tell the people affected.
6. Contacts: Vercel support, Neon support, Resend support, ICO 0303 123 1113.

## Monthly checks

- `npm audit` and update dependencies (`npm outdated`), especially `sharp`, `pg` and `@node-rs/argon2`.
- Vercel Logs: unusual numbers of `login_failed`, `rate_limited` or 500 errors.
- Spend on Vercel, Neon, Resend and Blob.
- Open reports in the `reports` table.
- Every few months, test restoring a Neon backup.

Get a professional penetration test before the site has a lot of users, or before adding payments.
