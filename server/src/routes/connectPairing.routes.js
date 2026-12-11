import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireOwner, requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { auditMiddleware } from '../middleware/audit.middleware.js';
import * as ctrl from '../controllers/connectPairing.controller.js';

const claimLimiter = rateLimit({ windowMs: 60_000, max: 5 });

const router = Router();
router.post('/me/connect-agent/pair/start', requireOwner, auditMiddleware('connect.token_issued'), ctrl.startPair);
router.delete('/me/connect-agent/:agentId', requireOwner, auditMiddleware('connect.token_revoked'), ctrl.revoke);
router.get('/me/connect-agent/status', requireOwnerOrManager, ctrl.status);

export const claimRouter = Router();
claimRouter.post('/pair/claim', claimLimiter, ctrl.claimPair);

export default router;
