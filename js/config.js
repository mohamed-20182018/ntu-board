/* The Board: front-end settings. This is the only file you edit to connect a backend.
 *
 *   mode: "http"  Talks to the real backend (backend/, run locally with `npm run dev`, on Vercel at /api/v1). This is the default.
 *   mode: "mock"  Runs entirely in the browser with example data (js/mock-backend.js). No server needed.
 */
window.BOARD_CONFIG = {
  mode: 'http',
  apiBase: '/api/v1',          // used when mode is "http". Can be a full URL like https://api.example.com/api/v1
  useCookies: true,            // true = HttpOnly session cookie (the real backend). false = Bearer token (old demo server)
  pollMs: null,                // how often to check for new messages. null = 4000 (1500 in mock mode)
  mockLatency: [120, 320],     // fake network delay in mock mode, in ms [min, max]
  mockPersist: true,           // keep mock data in this browser between refreshes
  demoLogins: false            // shows the "demo business account" shortcut on the login form. Set false in production
};
