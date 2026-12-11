import { Router } from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { auditMiddleware } from '../middleware/audit.middleware.js';
import * as ctrl from '../controllers/brainExtension.controller.js';

const router = Router({ mergeParams: true });
router.get('/extension/pulse', requireOwnerOrManager, auditMiddleware('read.brain.pulse'), ctrl.pulse);
router.get('/extension/alerts', requireOwnerOrManager, auditMiddleware('read.brain.alerts'), ctrl.alerts);
router.get('/extension/forecast', requireOwnerOrManager, auditMiddleware('read.brain.forecast'), ctrl.forecast);
router.post('/extension/ask', requireOwnerOrManager, auditMiddleware('read.brain.ask'), ctrl.ask);

export default router;
