/* Picture uploads.
   Every picture is decoded and re-encoded with sharp before it is stored. That:
   - proves it really is an image (the file's contents decide, not its name or the type the browser claims)
   - removes everything else in the file: hidden data, scripts, and photo metadata such as GPS location
   - caps the size.
   Production stores the result in Vercel Blob (BLOB_READ_WRITE_TOKEN). Locally it goes to .data/uploads. */
const fs = require('fs');
const path = require('path');
const { HttpError } = require('./util');

const SIZES = { avatar: { width: 512, height: 512, fit: 'cover' }, banner: { width: 1500, height: 500, fit: 'cover' }, photo: { width: 1600, height: 1600, fit: 'inside' } };
const ALLOWED = { avatar: ['jpeg', 'png', 'webp'], banner: ['jpeg', 'png', 'webp'], photo: ['jpeg', 'png', 'webp', 'gif'] };
const LOCAL_DIR = path.join(__dirname, '..', '.data', 'uploads');

async function processImage(buf, purpose) {
  const sharp = require('sharp');
  let meta;
  try { meta = await sharp(buf, { limitInputPixels: 40e6 }).metadata(); }
  catch (_) { throw new HttpError(415, 'unsupported_type', 'That file is not a picture we can read. Use JPG, PNG or WebP.'); }
  if (!ALLOWED[purpose].includes(meta.format)) throw new HttpError(415, 'unsupported_type', purpose === 'photo' ? 'Only JPG, PNG, WebP or GIF pictures.' : 'Profile and cover pictures must be JPG, PNG or WebP.');
  const s = SIZES[purpose];
  return sharp(buf, { limitInputPixels: 40e6, animated: false })
    .rotate() // apply the camera's orientation, then the orientation tag is dropped with the rest of the metadata
    .resize({ width: s.width, height: s.height, fit: s.fit, withoutEnlargement: s.fit === 'inside' })
    .webp({ quality: 82 })
    .toBuffer();
}

async function store(id, data) {
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const { put } = require('@vercel/blob');
    const r = await put(`uploads/${id}.webp`, data, { access: 'public', contentType: 'image/webp', addRandomSuffix: true });
    return r.url;
  }
  if (process.env.VERCEL) throw new Error('BLOB_READ_WRITE_TOKEN is not set. Connect Vercel Blob to this project.');
  fs.mkdirSync(LOCAL_DIR, { recursive: true });
  fs.writeFileSync(path.join(LOCAL_DIR, `${id}.webp`), data);
  return `/uploads/${id}.webp`;
}

/* Deletes stored pictures (used when an account is deleted or an upload was never used). */
async function remove(urls) {
  urls = (urls || []).filter(Boolean);
  if (!urls.length) return;
  const blob = urls.filter(u => /^https:\/\//.test(u)), local = urls.filter(u => u.startsWith('/uploads/'));
  if (blob.length && process.env.BLOB_READ_WRITE_TOKEN) await require('@vercel/blob').del(blob);
  for (const u of local) { const f = path.join(LOCAL_DIR, path.basename(u)); if (/^up_[A-Za-z0-9_-]+\.webp$/.test(path.basename(u))) fs.rmSync(f, { force: true }); }
}

module.exports = { processImage, store, remove, LOCAL_DIR };
