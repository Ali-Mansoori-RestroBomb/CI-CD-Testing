import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { putPublicObject } from '../services/storage.service.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(png|jpe?g|webp|gif)$/.test(file.mimetype)),
});

/** Screenshot upload for support chat. `prefix(req)` → storage key folder. */
export function uploadSupportAttachment(prefix) {
  return [
    (req, res, next) => upload.single('file')(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.message });
      return next(err);
    }),
    async (req, res, next) => {
      try {
        if (!req.file) return res.status(400).json({ error: 'Attach an image (PNG, JPG, WEBP or GIF)' });
        const ext = req.file.mimetype.split('/')[1].replace('jpeg', 'jpg');
        const key = `support/${prefix(req)}/${randomUUID()}.${ext}`;
        let url;
        try {
          url = await putPublicObject({ key, body: req.file.buffer, contentType: req.file.mimetype });
        } catch (e) {
          // Same discrimination as expenses uploadReceipt: known misconfiguration ≠ bug.
          if (/storage/i.test(e.message || '')) return res.status(503).json({ error: 'Attachment storage is not configured' });
          throw e;
        }
        res.status(201).json({ url });
      } catch (err) { next(err); }
    },
  ];
}
