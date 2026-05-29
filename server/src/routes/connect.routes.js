import { Router } from 'express';
import multer from 'multer';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { auditMiddleware } from '../middleware/audit.middleware.js';
import { requireConnectAgent } from '../middleware/connectAgent.middleware.js';
import * as ctrl from '../controllers/connect.controller.js';

const ALLOWED_EXTS = /\.(csv|xlsx|xls|tsv|txt)$/i;
function fileFilter(_req, file, cb) {
  if (ALLOWED_EXTS.test(file.originalname)) {
    cb(null, true);
  } else {
    const err = new Error('INVALID_FILE_TYPE');
    err.code = 'INVALID_FILE_TYPE';
    cb(err, false);
  }
}
const upload = multer({ dest: 'uploads/connect-imports/', limits: { fileSize: 100 * 1024 * 1024, files: 10 }, fileFilter });
const router = Router();

router.post('/consent', requireOwnerOrManager, auditMiddleware('consent.received'), ctrl.postConsent);
router.get('/consent/dpa', auditMiddleware('read.consent.dpa'), ctrl.getDpa);

const handleUpload = (req, res, next) => {
  upload.array('files', 10)(req, res, (err) => {
    if (err) {
      if (err.code === 'INVALID_FILE_TYPE') {
        return res.status(400).json({ error: err.message, code: 'INVALID_FILE_TYPE' });
      }
      // multer throws "Multipart: Boundary not found" when no files/boundary
      if (err.message && err.message.includes('Boundary not found')) {
        return res.status(400).json({ error: 'no files attached', code: 'NO_FILES' });
      }
      return res.status(400).json({ error: err.message, code: 'UPLOAD_ERROR' });
    }
    next();
  });
};
router.post('/imports', requireOwnerOrManager, handleUpload, auditMiddleware('import.start'), ctrl.postImport);
router.post('/agent/imports', requireConnectAgent, upload.array('files', 10), auditMiddleware('import.start'), ctrl.postAgentImport);
router.get('/agent/imports/:id', requireConnectAgent, ctrl.getAgentImport);
router.get('/imports/:id', requireOwnerOrManager, auditMiddleware('read.import'), ctrl.getImport);
router.get('/imports/:id/stream', requireOwnerOrManager, ctrl.streamImport);
router.post('/imports/:id/mapping', requireOwnerOrManager, auditMiddleware('import.mapping'), ctrl.postMapping);
router.post('/imports/:id/confirm', requireOwnerOrManager, auditMiddleware('import.confirm'), ctrl.postConfirm);
router.delete('/imports/:id', requireOwnerOrManager, auditMiddleware('import.cancel'), ctrl.deleteImport);

router.get('/first-pulse', requireOwnerOrManager, auditMiddleware('read.first_pulse'), ctrl.getFirstPulse);

router.post('/grievance', requireOwnerOrManager, auditMiddleware('consent.grievance_filed'), ctrl.postGrievance);
router.post('/telemetry', ctrl.postTelemetry);
router.get('/sync-status', requireOwnerOrManager, ctrl.getSyncStatus);

export default router;
