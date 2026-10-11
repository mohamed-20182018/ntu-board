# the Board: front end

Plain HTML, CSS and JavaScript. No build step, no front-end dependencies.

## Run it

`npm run dev` (see the README) runs the pages with the real backend. `npm run dev:mock` runs them against the old fake backend in `server/dev-server.js`. To use the in-browser demo with no server at all, set `mode: 'mock'` in `js/config.js` and open `index.html`; add `?resetmock` to the address to wipe its data.

## How it talks to the backend

Every network call goes through one object, `API` in `js/api.js`. With the real backend (`mode: 'http'`, `useCookies: true`) the session is an HttpOnly cookie: the page never sees it, and only keeps a `board.authed` hint in localStorage so it knows to call `/auth/me` on load. Sign-up returns `{ pending: true }` and the login dialog shows "Check your email"; the email links open `verify.html` and `reset.html` (`js/ui-account.js`).

|---|
| `index.html` | Home: hero, top strip, browse (categories, types, filters) |
| `how-it-works.html` | How it works, safety, questions |
| `messages.html` | Messages page (inbox and chat) |
| `js/ui-shell.js` | Header, footer and mobile menu shared by every page |
| `css/styles.css` | All styling (dark and light follow the system) |
| `js/config.js` | **The one place to switch mock / http and set the API address** |
| `js/api.js` | API client: requests, tokens, errors, uploads. Same methods in both modes |
| `js/mock-backend.js`, `js/seed.js` | In-browser fake server and example data. Also used by the dev server |
| `js/ui-core.js` | Icons, categories, small helpers |
| `js/ui-auth.js` | Sign up, log in, forgot password, "check your email", session |
| `js/ui-account.js` | The confirm-email and reset-password pages |
| `js/ui-browse.js` | Search, filters, tabs, cards, top strip |
| `js/ui-register.js` | Register a business, society or notice (uploads + create) |
| `js/ui-detail.js` | Business profile, reviews, photos, full-screen highlights |
| `js/ui-messages.js` | Messages, unread badge, polling |
| `js/ui-dashboard.js` | Student dashboard and business dashboard |
| `js/main.js` | Start-up |
| `server/dev-server.js` | Zero-dependency Node server for local testing |
| `API.md` | The contract |

## What the UI already handles

Loading skeletons, error messages with retry, empty states, busy buttons, stale-response protection on search, "show more" paging, session restore on reload, automatic logout when the server returns 401, optimistic message sending that rolls back on failure, image resizing before upload.

## Things the backend must enforce

The UI only hides things. See "Rules the server must enforce" in `API.md`: reviews need a completed appointment (one per student per business), only thread participants can read a thread, only the business can mark an appointment complete, uploads are validated server-side, passwords are hashed.

## Still to build (not front-end)

Email verification, password reset, moderation queue for new listings, editing and deleting a listing, a real booking system (today an appointment is "complete" when the owner marks it in Messages), push or email notifications.
