/**
 * connectFunnel.routes.js
 *
 * Mounted at /api/v1/superadmin/connect by app.js.
 * Auth: requireSuperadmin (same array middleware used across all superadmin routes).
 */
import { Router } from 'express';
import { requireSuperadmin } from '../middleware/auth.middleware.js';
import { getFunnelMetrics } from '../controllers/connectFunnel.controller.js';

const router = Router();

router.get('/funnel', ...requireSuperadmin, getFunnelMetrics);

export default router;
