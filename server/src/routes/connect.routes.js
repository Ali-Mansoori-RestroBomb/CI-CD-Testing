import { Router } from 'express';
import multer from 'multer';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { auditMiddleware } from '../middleware/audit.middleware.js';
import * as ctrl from '../controllers/connect.controller.js';

const upload = multer({ dest: 'uploads/connect-imports/', limits: { fileSize: 100 * 1024 * 1024, files: 10 } });
const router = Router();

router.post('/consent', requireOwnerOrManager, auditMiddleware('consent.received'), ctrl.postConsent);
router.get('/consent/dpa', auditMiddleware('read.consent.dpa'), ctrl.getDpa);

router.post('/imports', requireOwnerOrManager, upload.array('files', 10), auditMiddleware('import.start'), ctrl.postImport);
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
