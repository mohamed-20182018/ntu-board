/* The Board: front-end settings.
 *
 *   mode: "http"              (this branch) Talks to the real backend (backend/, run locally with `npm run dev`, on Vercel at /api/v1).
 *   mode: "mock" + supabase   (the live site on main) Listings come from Supabase. Accounts, messages and reviews are a demo
 *                             kept only in the visitor's browser.
 *   mode: "mock", no supabase Everything is example data in the browser (for working on the design). No server needed.
 */
window.BOARD_CONFIG = {
  mode: 'http',
  supabase: {                  // only used in "mock" mode
    url: 'https://xvenwgfvgkdauxfkcgcg.supabase.co',
    key: 'sb_publishable_BgpvbiU9CkH2y1WSS3ZPWw_6yTCivS0'   // public by design; the rules in supabase/security.sql protect the data
  },
  apiBase: '/api/v1',          // used when mode is "http". Can be a full URL like https://api.example.com/api/v1
  useCookies: true,            // true = HttpOnly session cookie (the real backend). false = Bearer token (old demo server)
  pollMs: null,                // how often to check for new messages. null = 4000 (1500 in mock mode)
  mockLatency: [120, 320],     // fake network delay in mock mode, in ms [min, max]
  mockPersist: true,           // keep mock data in this browser between refreshes
  demoLogins: false            // shows the "demo business account" shortcut on the login form. Set false in production
};
