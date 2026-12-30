# The Board: REST API contract

This is everything the front end expects from a backend. Build to this and the site works with no front-end changes.

The real implementation is `backend/app.js` (run locally with `npm run dev`, on Vercel as `api/index.js`). `js/mock-backend.js` is a simpler in-browser copy used only for demo mode.

- Base URL: `/api/v1` on the same site as the pages. Keep it same-site: the session cookie and the Origin check depend on it.
- Format: JSON in, JSON out (`Content-Type: application/json` is required on every POST with a body), except uploads (multipart).
- Auth: an `HttpOnly`, `Secure`, `SameSite=Lax` session cookie (`__Host-board_sid` in production, `board_sid` on localhost). JavaScript can't read it. It is set by login, email confirmation and password reset, lasts 30 days, and is cleared by logout. Only a SHA-256 hash of it is stored in the database.
- Every POST must carry an `Origin` header matching the site (browsers add it). Others get `403 forbidden`.
- Times: ISO 8601 UTC strings (`2026-10-08T14:03:00Z`). The front end formats them.
- IDs: opaque random strings. The front end never parses them.
- Every API reply has `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and a `default-src 'none'` CSP.

## Two kinds of account

Every user has `type`: `student` or `business`. The front end shows a different dashboard and inbox for each, but the **server must enforce it**:

| | student | business |
|---|---|---|
| Browse, search, view profiles | yes | yes |
| Message a business, leave a review (after an appointment) | yes | yes |
| `GET /threads?as=business`, `POST /threads/:id/complete` | 403 | yes, for own listings only |
| `POST /listings`, `GET /me/listings` | 403 / empty | yes |
| `GET /me/dashboard` | student dashboard | business dashboard |

A student can switch with `POST /auth/upgrade`. Signing up as `business` does it from the start.

## Errors

Every non-2xx response has this body:

```json
{ "error": { "code": "validation_failed", "message": "Add a name to continue.", "fields": { "name": "Required" } } }
```

`message` is shown to the student as is, so write it in plain English. `fields` is optional.

| HTTP | `code` | When |
|---|---|---|
| 400 | `validation_failed` | Bad or missing input |
| 400 | `invalid_token` | An email link that is wrong, used or expired |
| 401 | `unauthenticated` | Not logged in or the session ended. The front end logs the user out and asks them to sign in again |
| 401 | `invalid_credentials` | Login with a wrong email or password (one message for both) |
| 403 | `email_unverified` | Login with the right password before the email is confirmed. A new link is sent |
| 403 | `forbidden` | Signed in but not allowed (not your listing, not your thread) |
| 403 | `not_eligible` | Review rules not met |
| 404 | `not_found` | Missing resource |
| 405 | `method_not_allowed` | Right path, wrong method |
| 409 | `conflict` | Already reviewed |
| 413 | `too_large` | Upload too big |
| 415 | `unsupported_type` | Upload is not an allowed image type |
| 429 | `rate_limited` | Too many tries (login, sign-up, messages, uploads and so on) |
| 500 | `server_error` | Our fault. Never includes details |

## Objects

**User**
```json
{ "id": "u_1", "name": "Ayuba", "email": "a@example.com", "type": "student" }
```
`type` is `student` or `business`. Never return the password or hash.

**ListingSummary** (cards)
```json
{
  "id": "svc_fade-theory", "kind": "services", "area": "Lenton", "name": "Fade Theory",
  "cat": "Hair", "sub": "Barbers", "desc": "Clean fades...",
  "meta": ["Lenton", "Evenings and weekends"],
  "contact": "@fade.theory",
  "avatar": "https://.../a.jpg", "banner": "https://.../cover.jpg",
  "photos": ["https://.../1.jpg"],
  "from": "From £15",
  "rating": 4.7, "reviewCount": 3,
  "status": "live", "example": false
}
```
`banner` is the wide cover image shown at the top of a profile (like X/Twitter); the avatar overlaps it. `kind` is `services` or `official` (`socs` is reserved for later). `area` is where a business is based (one of `GET /areas`, or `Online`); it drives "Recommended for you". `sub`, `from`, `avatar`, `rating` may be null/absent (societies and notices have no `sub`, `from`, `rating`). `from` is the lowest price in the menu, ignoring the group called `Add-ons`. `example` is only true for seeded demo rows.

**Listing** (detail) = ListingSummary plus:
```json
{
  "menu": [ { "group": null, "items": [ { "name": "Fade", "price": "£25" } ] },
            { "group": "Add-ons", "items": [ { "name": "Beard trim", "price": "+£5" } ] } ],
  "policy": "Late policy: ...",
  "sections": [
    { "title": "Late fees", "type": "fees", "rows": [ { "label": "Up to 10 minutes", "value": "Grace period, no fee" } ] },
    { "title": "Late policy", "type": "list", "items": ["There is a 10 minute grace period."] }
  ],
  "ownerId": "u_9",
  "avgResponseSeconds": 960
}
```
`avgResponseSeconds` is the average time the business took to answer a student message (ignore auto-replies; `null` until there is data). The profile shows "Replies in about 16 min". `sections` become the full-screen "highlights" on a profile. `type: "fees"` renders rows, `type: "list"` renders one slide per item. Prices are display strings, not numbers.

**Review**
```json
{ "id": "r_1", "rating": 5, "text": "...", "author": "Jaden M.", "createdAt": "...", "mine": false, "verified": true, "example": false }
```
`mine` is true when the token's user wrote it. `verified` means it came from a completed appointment.

**Thread / Message**
```json
{
  "id": "th_1", "listingId": "svc_fade-theory", "listingName": "Fade Theory", "listingCat": "Hair", "listingSub": "Barbers",
  "clientId": "u_2", "clientName": "Maya Q.",
  "listingAvatar": "https://.../a.jpg", "listingRating": 4.7, "listingReviewCount": 3, "avgResponseSeconds": 960,
  "lastMessage": { "id": "m_9", "from": "client", "text": "Do you do fades...", "createdAt": "..." },
  "unread": 1, "appointmentCompleted": false
}
{ "id": "m_9", "threadId": "th_1", "from": "client", "type": "text", "text": "Hi", "createdAt": "...", "auto": false }
```
`from` is `client` or `business`, or `system` with `type: "system"` for notices such as "appointment complete". `unread` is the number of messages the *viewer* has not read. `auto` marks demo auto-replies and is never true on a real backend.

## Endpoints

### Meta
`GET /meta` returns `{ "counts": { "services": 19, "socs": 5, "official": 3 } }`. Counts of live listings.

`GET /areas` returns `{ "items": ["City centre", "Lenton", ..., "Online"] }`, the areas a business can pick.

`GET /recommended?lat=&lng=&area=&limit=6` returns `{ "basis": "location"|"area"|"rating", "items": [ListingSummary + distanceKm] }`. The home page sends `lat`/`lng` (rounded to about 1 km) if the student shares their location, or an `area` they picked, or nothing. Rank by rating adjusted for review count (so one 5-star review doesn't beat thirty 4.8s), number of reviews, and distance. `distanceKm` is null for Online businesses or when there is no location.

`GET /promoted?category=&sub=&lat=&lng=&limit=6&fill=true` returns `{ "items": [ListingSummary + distanceKm] }`, the paid "Sponsored" businesses for the home page spotlight. Ones matching the student's category/type come first (nearest first when `lat`/`lng` are sent). With `fill=true`, top up with other sponsored businesses when too few match, so the spotlight always has a few to slide through. Each ListingSummary also has `promoted: true|false`.

`GET /top` returns `{ "items": [ { "id": "...", "name": "...", "cat": "Hair", "rating": 4.7, "reviewCount": 3 } ] }` (`rating` is null with no reviews). The "Top businesses this week" strip, up to 8, best first. Rank however you like (reviews in the last 7 days, views, ratings).

### Auth
| | |
|---|---|
| `POST /auth/signup` | body `{ name, email, password, type }`. Password 8 to 128 characters. `type` is `student` or `business`. Always returns `202 { pending: true, email }`, even if the email already has an account (then the owner gets an "you already have an account" email instead), so sign-up can't be used to find out who is registered. Sends a confirmation link that expires in 24 hours. No session until the email is confirmed. |
| `POST /auth/verify` | body `{ token }` from the link `verify.html#token=…`. Confirms the email, sets the password chosen in the sign-up that sent this link, logs out any other sessions and logs in (sets the cookie). Returns `{ user }`. `400 invalid_token` if wrong, used or expired. Each link works once. |
| `POST /auth/resend-verification` | body `{ email }`. Sends a new confirmation link if that address has an unconfirmed account. Always `204`. |
| `POST /auth/login` | body `{ email, password }`. Returns `{ user }` and sets the cookie. `401 invalid_credentials` for a wrong email or password. `403 email_unverified` if the password is right but the email isn't confirmed yet (a new link is sent). Limited to 8 tries per email and 30 per connection every 15 minutes. |
| `POST /auth/forgot` | body `{ email }`. Sends a reset link (`reset.html#token=…`, expires in 30 minutes, cancels older ones) if the address has an account. Always `204`. |
| `POST /auth/reset` | body `{ token, password }`. Sets the new password, logs out every other session, logs in here and emails the owner that the password changed. Returns `{ user }`. |
| `POST /auth/logout` | Ends the session on the server and clears the cookie. `204`. |
| `GET /auth/me` | Returns `{ user }` (with `email`, the only place an email is ever returned), or 401. The front end calls this on page load. |

Email links carry the token after `#`, which browsers never send to a server or in a `Referer` header. `verify.html` and `reset.html` remove it from the address bar straight away.

### Listings
`GET /listings` query: `kind` (required), `category`, `sub`, `q` (search words), `sort` (`top`, `near`, `price`, `reviews`, `reply`; empty = your default order), `lat`/`lng` (optional, the student's rough location; when sent, add `distanceKm` to each item so cards can show "0.4 mi away"), `minRating` (1 to 5), `limit` (default 24, max 100), `offset`.
Returns `{ "items": [ListingSummary], "total": 19, "facets": { "subs": { "Barbers": 2, "Braids": 2 } } }`. `facets.subs` counts listings per type with every filter applied **except** `sub`, so the type buttons can show counts. Search should match name, category, sub, description, meta and menu item names. Only `status: "live"` rows.

`GET /listings/:id` returns `{ "listing": Listing }`. 404 if missing.

`POST /listings` (auth, **business accounts only**, else 403). body:
```json
{ "kind": "services", "name": "...", "cat": "Hair", "sub": "Barbers", "desc": "...", "meta": ["City centre"],
  "contact": "@x", "area": "Lenton", "menu": [ { "group": null, "items": [ { "name": "Fade", "price": "£25" } ] } ],
  "policy": "...", "sections": [ { "title": "Deposit", "items": ["£5 to book"] } ], "avatarId": "up_1", "bannerId": "up_4", "photoIds": ["up_2", "up_3"] }
```
Required: `kind`, `name`, `cat`, `desc`, `contact`, and `area` for services. `kind: "official"` should be limited to staff accounts (your call; the demo allows anyone). Max 4 photos. Every menu item needs a plain price (`£25`, `25` or `12.50`). `sections` are extra highlights (up to 6, up to 6 lines each). `avatarId`/`bannerId`/`photoIds` are ids from `/uploads` owned by the caller. Returns `201 { listing }` with `status: "pending"` if you moderate, or `"live"`. The front end shows "submitted for review" for `pending`.

`GET /me/listings` (auth) returns `{ "items": [ListingSummary + avgResponseSeconds] }`, the listings the user owns including pending ones.

### Dashboards and account
`GET /me/dashboard` (auth). The shape depends on the account type.

Student:
```json
{ "role": "student",
  "stats": { "conversations": 2, "unread": 1, "appointments": 1, "reviews": 0 },
  "toReview": [ { "listingId": "...", "name": "Fade Theory", "cat": "Hair", "avatar": null, "at": "..." } ],
  "threads": [Thread], "reviews": [ { "id": "..", "listingId": "..", "listingName": "..", "rating": 5, "text": "..", "createdAt": ".." } ] }
```
`toReview` = completed appointments the student has not reviewed yet.

Business:
```json
{ "role": "business",
  "stats": { "rating": 4.7, "reviewCount": 3, "avgResponseSeconds": 960, "unread": 2, "openChats": 4, "appointments": 2 },
  "needsReply": [Thread], "listings": [ListingSummary + avgResponseSeconds],
  "reviews": [ { "id": "..", "listingId": "..", "listingName": "..", "rating": 5, "text": "..", "author": "..", "createdAt": ".." } ] }
```
`needsReply` = chats on the business's listings where the last message is from the customer or has unread messages.

`POST /auth/upgrade` (auth) switches the account to `business`. Returns `{ user }`.

### Uploads
`POST /uploads` (auth), `multipart/form-data` with fields `file` and `purpose` (`avatar`, `banner` or `photo`; no GIF for avatar or banner). Allowed: JPEG, PNG, WebP (GIF for photos). Max 4 MB. The server reads the picture itself (the file name and the type the browser claims are ignored), re-encodes it to WebP at a fixed size (avatar 512×512, banner 1500×500, photo up to 1600), which removes all metadata including GPS location, and stores it in Vercel Blob. Returns `201 { "id": "up_…", "url": "https://….public.blob.vercel-storage.com/uploads/….webp" }` (`/uploads/….webp` locally). An upload can only be attached to a listing or profile by the person who uploaded it.

### Reviews
`GET /listings/:id/reviews` returns:
```json
{ "items": [Review], "summary": { "avg": 4.7, "count": 3, "counts": { "5": 2, "4": 1, "3": 0, "2": 0, "1": 0 } },
  "viewer": { "canReview": false, "reason": "no_appointment" } }
```
`viewer.reason` is `null` when `canReview` is true, otherwise `login` (no token), `no_appointment`, or `already_reviewed`. The front end only decides what to show from this, so the server must be the one that enforces it.

`POST /listings/:id/reviews` (auth) body `{ rating: 1-5, text: "max 300 chars" }`. Returns `201 { review }`. **Server rules:** the user must have a completed appointment with this listing (see below), and may post only one review per listing. Otherwise `403 not_eligible` or `409 conflict`. The author name comes from the account, not the request.

### Messages
All thread routes require auth. A user may touch a thread only if they are its client, or they own its listing. Otherwise 403.

`GET /threads?as=client|business&listingId=` returns `{ "items": [Thread] }` newest activity first. `as=client` is threads where the user is the client. `as=business` is threads on listings the user owns (optionally for one `listingId`), business accounts only. The chat header for a student shows `listingAvatar`, `listingRating`, `listingReviewCount` and `avgResponseSeconds`, so return them on every Thread.

`POST /threads` body `{ listingId, text? }`. Gets or creates the thread between this user and that listing. Returns `{ thread }` (201 if new). A user cannot message their own listing.

`GET /threads/:id` returns `{ thread, messages: [Message] }` (oldest first).

`GET /threads/:id/messages?after=<messageId>` returns `{ items: [Message] }` newer than that message. Used for polling.

`POST /threads/:id/messages` body `{ text: "1-500 chars" }`. Returns `201 { message }`. Rate limit this.

`POST /threads/:id/read` marks the viewer's side read. `204`.

`GET /unread` returns `{ "count": 3 }`, total unread messages for the user across both roles. Polled about every 4 seconds while the tab is visible; keep it cheap. (Swap polling for WebSocket/SSE later if you want; only `js/ui-messages.js` changes.)

`POST /threads/:id/complete` (listing owner only) marks the appointment between this client and this listing complete. Adds a system message, sets `appointmentCompleted: true`, and creates the appointment record that unlocks one review. Idempotent. `403` if the caller does not own the listing.

`POST /threads/:id/report` body `{ reason? }`. Flags the conversation for moderators. `204`.

### Profiles and late fees
`GET /me/profile` (auth) returns `{ user, stats, lateFees, listings? }`. `user` has `bio`, `avatar`, `createdAt`. `stats` is `{ appointments, reviews, lateFees, lateFeeDefaults }`. A late fee **default** is a late fee that is still `unpaid`. `lateFees` is the user's own history: `[{ id, listingId, listingName, amount, minutes, status: "unpaid"|"paid"|"waived", createdAt }]`. `listings` is only for business accounts.

`POST /me/profile` (auth) body `{ name?, bio? (max 300), avatarId? }` (an upload with purpose `avatar`, or null to remove). Returns the same shape as `GET /me/profile`.

`GET /users/:id` (auth) returns someone's public profile: `{ user (no email), stats, listings? }`. No late fee history, just the counts. Businesses open this from a customer chat.

`POST /threads/:id/late-fee` (listing owner only) body `{ amount: 1-100, minutes? }`. Adds an `unpaid` late fee for that customer and a system message with `lateFeeId`. Returns `201 { lateFee }`.

`POST /late-fees/:id` (listing owner only) body `{ status: "paid"|"waived"|"unpaid" }`. Returns `{ lateFee }`.

Threads also carry `clientAvatar`, `clientLateFeeDefaults` (so a business sees a customer's record in the chat header) and `lateFees` (the fees on that chat). System messages about a late fee carry `lateFeeId`. `User` objects now include `avatar`, `bio`, `createdAt`.

### Read receipts and typing
Thread objects carry `otherReadAt` (when the other person last read the chat, or null) and `otherTyping` (true if they typed in the last 6 seconds). A message you sent is "read" when `otherReadAt` is at or after its `createdAt`.

| | |
|---|---|
| `GET /threads/:id/messages?after=` | Returns `{ items, otherReadAt, otherTyping }`. The open chat calls this every 2 seconds. |
| `POST /threads/:id/typing` | (auth, participants only) "I'm typing". The page sends it at most every 3 seconds while you type. `204`. |
| `POST /threads/:id/read` | Also records the read time used for receipts. Sending a message counts as reading the chat and clears your "typing". |

### Your data and the bot check
| | |
|---|---|
| `GET /me/export` | (auth) Everything stored about you as a JSON download. 5 per hour. |
| `POST /me/delete` | (auth) body `{ password }`. Deletes the account, listings, conversations, late fees and pictures. Reviews you wrote stay, shown as "Former member". `204`, clears the cookie. |
| `GET /auth/config` | `{ turnstileSiteKey }`, or null when the bot check is off. When on, `POST /auth/signup` and `POST /auth/forgot` need `turnstileToken` in the body, or they return `400 bot_check_failed`. |

## Rules the server must enforce

The front end hides buttons, but anyone can call the API directly.

1. Reviews: completed appointment required, one per student per listing, author from the account.
2. Thread access: only the client and the listing owner.
3. Only the listing owner can mark an appointment complete, and a student cannot complete their own.
4. Uploads: validate type by content, cap size, re-encode, strip EXIF, scope to the uploader.
5. Listings: sanitize text (the client escapes on output, but store clean data), cap lengths (name 80, desc 200, contact 120, menu 30 rows, 4 photos), approve before `live` if you moderate.
6. Passwords hashed, login rate limited, sessions revocable.
7. Never trust `mine`, `ownerId`, `author`, or `verified` from the request body.

8. A student's profile (`GET /users/:id`) is only shown to themselves and to businesses they have messaged. Businesses' profiles are shown to anyone logged in. Emails are never shown to other people.
9. Example listings (from `npm run seed`) have no owner and can't be messaged.

## Notes for thread routes

Every thread route also receives `?as=client|business`. The real backend ignores it: a user is either the thread's client or its listing's owner, never both. Anyone else gets `404`, so ids of other people's conversations reveal nothing.

## Mock-only extras (not part of the contract)

`POST /demo/appointments { listingId }` makes the signed-in student eligible to review, so the review flow can be tried without an owner. Only the mock backend has it. In demo mode sign-up logs you in straight away, and email links don't work.

Demo accounts (`owner@demo.test` / `demo1234` owns Fade Theory, `maya@demo.test` / `demo1234` is a student) exist in the mock and in the local database `npm run dev` creates. They are never created when `DATABASE_URL` is set.

### Admin: take-downs and warnings
Only accounts in `ADMIN_EMAILS`; everyone else gets 404.
- `GET /admin/listings?status=live|removed&q=` lists pages with their owner and number of warnings (newest 50).
- `POST /admin/listings/:id` body `{ "status": "removed", "reason": "..." }` takes a page down (or turns down a pending one). The reason is required. `{ "status": "live" }` approves it or puts it back.
- `POST /admin/listings/:id/warn` body `{ "text": "max 500 chars" }` warns the owner. The page stays up.

The owner is told by email and in `notices` on `GET /me/dashboard`. `GET /auth/me` has `notices` (unread count) until `POST /me/notices/seen`.

### Owners: editing and hiding a listing
Only the listing's owner; everyone else gets 404. A page the Board took down answers 403.
- `GET /me/listings/:id` returns `{ id, kind, status, review, changes, live, draft }`. `live` and `draft` are in the shape the form uses. `changes` is `waiting`, `declined` or null.
- `POST /me/listings/:id` takes the same body as `POST /listings` and returns `{ status, waiting }`. With `LISTING_APPROVAL=1`, prices, area and removals on a live page show at once; anything with new words or pictures waits in `listings.draft` for an admin.
- `POST /me/listings/:id/hide` hides a live page (status `closed`), or deletes one that was never approved. `POST /me/listings/:id/show` brings a hidden page back.

Admins: `GET /admin/queue` has `edits`, `GET /admin/listings/:id` has `rev` and `edit: { changed, before, after }`, and `POST /admin/listings/:id/changes` takes `{ approve, rev, reason }`. `rev` changes on every save, so approving a version the admin hasn't seen answers 409. `reason` is required to turn changes down.

### Emails about new messages
Sent once per chat until the reader opens it, never while they have it open, and never with the message's text. `POST /me/profile { "emailMessages": false }` switches them off.
