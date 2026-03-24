import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { getObjectStorage, putPublicObject } from '../services/storage.service.js';

const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
const MAX_SIZE = 5 * 1024 * 1024; // 5MB
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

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
      return res.status(400).json({ error: 'image (base64 data URL) required' });
    }
    const match = image.match(/^data:(\w+\/\w+);base64,(.+)$/);
    if (!match) {
      return res.status(400).json({
        error: 'Invalid image format; use data URL (data:image/...;base64,...)',
      });
    }
    const base64 = match[2];
    const buf = Buffer.from(base64, 'base64');
    if (buf.length > MAX_SIZE) {
      return res.status(400).json({ error: 'Image too large (max 5MB)' });
    }
    const detected = detectMimeFromMagic(buf);
    if (!detected || !ALLOWED_TYPES.includes(detected)) {
      return res.status(400).json({
        error: 'Invalid or unsupported image type (allowed: jpeg, png, gif, webp)',
      });
    }
    const mime = detected;
    const ext = mime.split('/')[1] === 'jpeg' ? 'jpg' : mime.split('/')[1];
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
