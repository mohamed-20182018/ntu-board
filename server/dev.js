#!/usr/bin/env node
/* The Board: local server with the REAL backend.
 *
 *   npm run dev            then open http://localhost:8787
 *
 * - The website files, with the same security headers as on Vercel (read from vercel.json).
 * - /api/v1/* answered by backend/app.js, the same code Vercel runs.
 * - The database is PGlite (real Postgres inside Node) saved in .data/pglite. Delete that folder to start again.
 *   Set DATABASE_URL in .env to use a real Postgres instead.
 * - Emails are printed here in the terminal instead of being sent (unless RESEND_API_KEY is set),
 *   so you can click the confirm / reset links yourself.
 * - Pages reload by themselves when you change a file. */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
/* Load .env.local and .env if they exist (simple KEY=value lines). Empty values are skipped. */
for (const f of ['.env.local', '.env']) {
  try {
    for (const line of fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n')) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      const v = m && m[2].replace(/^(['"])(.*)\1$/, '$2');
      if (m && v && process.env[m[1]] === undefined) process.env[m[1]] = v;
    }
  } catch (_) {}
}

const PORT = +process.argv[2] || +process.env.PORT || 8787;
if (!process.env.APP_URL) process.env.APP_URL = `http://localhost:${PORT}`;
const { handler } = require('../backend/app');
const { seed } = require('../backend/seed');
const { LOCAL_DIR } = require('../backend/storage');

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2' };

/* The same page headers as production, minus the HTTPS-only ones (localhost is plain http). */
function pageHeaders(p) {
  const out = {};
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  for (const rule of cfg.headers || []) {
    const re = new RegExp('^' + rule.source.replace(/\./g, '\\.').replace('(.*)', '.*') + '$');
    if (re.test(p)) for (const h of rule.headers) out[h.key] = h.value;
  }
  delete out['Strict-Transport-Security'];
  if (out['Content-Security-Policy']) out['Content-Security-Policy'] = out['Content-Security-Policy'].replace(/;\s*upgrade-insecure-requests/, '');
  return out;
}

/* Live reload, as an external script so it works under the Content-Security-Policy. */
const liveClients = new Set();
const LIVE_JS = "(function(){var es=new EventSource('/__live');var up=false;es.onmessage=function(e){if(e.data==='reload')location.reload()};es.onopen=function(){if(up)location.reload();up=true};})();";
let liveT = null;
try {
  fs.watch(ROOT, { recursive: true }, (ev, f) => {
    if (!f || /(^|[\\/])(\.git|node_modules|\.data|public|backend|server|test)([\\/]|$)|\.DS_Store$/.test(f)) return;
    clearTimeout(liveT); liveT = setTimeout(() => { for (const r of liveClients) r.write('data: reload\n\n'); }, 120);
  });
} catch (_) { /* recursive watch not supported here; reload by hand */ }

function serveFile(res, file, headers) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const ext = path.extname(file);
    if (ext === '.html') buf = Buffer.from(buf.toString().replace('</body>', '<script src="/__live.js"></script></body>'));
    res.writeHead(200, Object.assign({ 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' }, headers));
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/v1' || url.pathname.startsWith('/api/v1/')) return handler(req, res);
  if (url.pathname === '/__live') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(': hi\n\n'); liveClients.add(res); req.on('close', () => liveClients.delete(res)); return;
  }
  if (url.pathname === '/__live.js') { res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' }); return res.end(LIVE_JS); }
  /* Uploaded pictures (production uses Vercel Blob instead). */
  const up = /^\/uploads\/(up_[A-Za-z0-9_-]+\.webp)$/.exec(url.pathname);
  if (up) return serveFile(res, path.join(LOCAL_DIR, up[1]), { 'X-Content-Type-Options': 'nosniff' });

  let p; try { p = decodeURIComponent(url.pathname); } catch (_) { p = '/'; }
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(ROOT, p));
  const rel = path.relative(ROOT, file);
  /* Only what the build copies to public/ is served, the same as on Vercel. */
  if (!file.startsWith(ROOT + path.sep) || !/^([a-z-]+\.html|favicon\.ico|robots\.txt|(css|js|img|fonts)[\\/].+)$/.test(rel)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found');
  }
  serveFile(res, file, pageHeaders(p));
});

(process.env.DATABASE_URL || process.env.POSTGRES_URL ? Promise.resolve({ skipped: true }) : seed()).then(r => {
  if (!r.skipped) console.log(`Added example listings${r.demo ? ' and demo accounts (owner@demo.test / demo1234, maya@demo.test / demo1234)' : ''}.`);
  server.listen(PORT, () => console.log(`\nThe Board (real backend): http://localhost:${PORT}\nEmails are printed below instead of being sent.${process.env.DATABASE_URL ? '' : ' Data is saved in ' + (process.env.PGLITE_DIR === 'memory' ? 'memory only (lost when you stop).' : '.data/pglite.')}\n`));
}).catch(e => { console.error('Could not start:', e.message); process.exit(1); });
