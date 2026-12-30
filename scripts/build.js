/* Vercel build step: copies only the public front-end files into public/.
   Vercel serves public/ as the website, so server code (backend/, api/, server/, test/, package files)
   can never be downloaded from the site. The API itself runs from api/index.js. */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'public');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);
/* The demo backend and its example data are only for local testing, so they are left out of the live site.
   The example photos are kept, for the example businesses an admin can add from Admin > Test data. */
const DEMO_ONLY = ['js/seed.js', 'js/mock-backend.js',
  /* the Supabase home page and its extras from main; this front end doesn't use them */
  'js/home.js', 'js/blast.js', 'js/vendor'];
for (const f of fs.readdirSync(ROOT)) {
  if (/^[a-z-]+\.html$/.test(f)) {
    let html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const d of DEMO_ONLY) html = html.replace(new RegExp('<script src="' + d.replace('.', '\\.') + '"></script>\\n?', 'g'), '');
    html = html.replace(/<!-- Order matters[^>]*-->\n?/, '');
    fs.writeFileSync(path.join(OUT, f), html);
  } else if (f === 'favicon.ico' || f === 'robots.txt') fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
}
for (const dir of ['css', 'js', 'img', 'fonts']) {
  if (fs.existsSync(path.join(ROOT, dir))) fs.cpSync(path.join(ROOT, dir), path.join(OUT, dir), { recursive: true, filter: src => { const rel = path.relative(ROOT, src).split(path.sep).join('/'); return !DEMO_ONLY.some(d => rel === d || rel.startsWith(d + '/')); } });
}
console.log('Front end copied to public/:', fs.readdirSync(OUT).join(', '));
