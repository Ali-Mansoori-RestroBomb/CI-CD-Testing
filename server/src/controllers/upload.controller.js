import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { getObjectStorage, putPublicObject } from '../services/storage.service.js';

const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
const MAX_SIZE = 8 * 1024 * 1024; // 8MB

function detectMimeFromMagic(buf) {
  if (buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf.length >= 12 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  )
    return 'image/webp';
  return null;
}

function ensureUploadsDir() {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
}

export async function uploadPhoto(req, res, next) {
  try {
    const { image } = req.body;
    if (!image || typeof image !== 'string') {
      return res.status(400).json({ error: 'No image was received. Please choose a file and try again.' });
    }
    // Accept any declared MIME (image/jpeg, image/heic, image/svg+xml, …) — not just \w/\w.
    const match = image.match(/^data:([^;,]+);base64,(.+)$/);
    if (!match) {
      return res.status(400).json({
        error: 'Could not read that file. It may be corrupt or not a valid image — try a different file.',
      });
    }
    const declaredMime = String(match[1]).toLowerCase();
    const base64 = match[2];
    const buf = Buffer.from(base64, 'base64');
    if (!buf.length) {
      return res.status(400).json({ error: 'The image is empty or corrupt. Please try a different file.' });
    }
    if (buf.length > MAX_SIZE) {
      const mb = (buf.length / (1024 * 1024)).toFixed(1);
      return res.status(400).json({ error: `Image is too large (${mb} MB). Maximum allowed is 8 MB.` });
    }
    // Trust the magic bytes when we recognise them (jpeg/png/gif/webp); otherwise fall
    // back to the declared type so any image format (HEIC, AVIF, SVG, BMP, …) is accepted.
    const detected = detectMimeFromMagic(buf);
    const mime = detected || declaredMime;
    if (!mime.startsWith('image/')) {
      return res.status(400).json({
        error: `That file is not an image (detected "${mime || 'unknown'}"). Please upload an image file such as JPG, PNG, WEBP, GIF or HEIC.`,
      });
    }
    const subtype = (mime.split('/')[1] || 'img').replace('+xml', '').replace(/[^a-z0-9]/g, '');
    const ext = subtype === 'jpeg' ? 'jpg' : (subtype || 'img');
    const filename = `${randomUUID()}.${ext}`;
    const key = `uploads/${filename}`;

    const storage = getObjectStorage();
    if (storage.mode !== 'none') {
      const url = await putPublicObject({ key, body: buf, contentType: mime });
      return res.json({ url });
    }

    ensureUploadsDir();
    const filepath = path.join(UPLOADS_DIR, filename);
    fs.writeFileSync(filepath, buf);
    const baseUrl =
      process.env.API_BASE_URL ||
      process.env.CLIENT_URL ||
      `http://localhost:${process.env.PORT || 5000}`;
    const url = `${baseUrl.replace(/\/$/, '')}/uploads/${filename}`;
    res.json({ url });
  } catch (err) {
    next(err);
  }
}
