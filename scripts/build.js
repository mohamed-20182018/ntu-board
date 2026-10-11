/* Vercel build step: copies only the public front-end files into public/.
   Vercel serves public/ as the website, so server code (backend/, api/, server/, test/, package files)
   can never be downloaded from the site. The API itself runs from api/index.js. */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'public');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);
for (const f of fs.readdirSync(ROOT)) {
  if (/^[a-z-]+\.html$/.test(f) || f === 'favicon.ico' || f === 'robots.txt') fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
}
for (const dir of ['css', 'js', 'img', 'fonts']) {
  if (fs.existsSync(path.join(ROOT, dir))) fs.cpSync(path.join(ROOT, dir), path.join(OUT, dir), { recursive: true });
}
console.log('Front end copied to public/:', fs.readdirSync(OUT).join(', '));
