import { Router } from 'express';
import multer from 'multer';
import { requireRestaurantsOrCreator } from '../middleware/creatorOrPermission.js';
import { resolveMime } from '../services/menuExtraction/mime.js';
import * as ctrl from '../controllers/menuExtraction.controller.js';

export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 12 * 1024 * 1024;

const router = Router({ mergeParams: true });

// Off by default until Gemini credits are restored and the live check passes (spec §10).
function requireMenuExtractionEnabled(req, res, next) {
  if (process.env.MENU_EXTRACTION_ENABLED !== 'true') return res.status(404).json({ error: 'Not found' });
  next();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES },
  fileFilter: (_req, file, cb) => {
    if (resolveMime(file)) return cb(null, true);
    const err = new Error('Upload JPEG, PNG, WebP, HEIC or PDF files');
    err.code = 'INVALID_FILE_TYPE';
    cb(err);
  },
});

function handleUpload(req, res, next) {
  upload.array('files', MAX_FILES)(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'INVALID_FILE_TYPE') return res.status(400).json({ error: err.message, code: err.code });
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Each file must be 12 MB or less — split large PDFs or upload page photos', code: 'FILE_TOO_LARGE' });
    }
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: `Upload at most ${MAX_FILES} files`, code: 'TOO_MANY_FILES' });
    }
    if (err.message?.includes('Boundary not found')) return res.status(400).json({ error: 'No files attached', code: 'NO_FILES' });
    return res.status(400).json({ error: err.message, code: 'UPLOAD_ERROR' });
  });
}

const gate = [requireMenuExtractionEnabled, ...requireRestaurantsOrCreator('id')];

router.get('/', ...gate, ctrl.listJobs);
router.post('/', ...gate, handleUpload, ctrl.createJob);
router.get('/:jobId', ...gate, ctrl.getJob);
router.post('/:jobId/files/:index/retry', ...gate, ctrl.retryFile);
router.patch('/:jobId/draft', ...gate, ctrl.saveDraft);
router.post('/:jobId/commit', ...gate, ctrl.commitJob);
router.post('/:jobId/undo', ...gate, ctrl.undoJob);

export default router;
