/**
 * connectFunnel.routes.js
 *
 * Mounted at /api/v1/superadmin/connect by app.js.
 * Auth: requirePermission('business_metrics') (same fine-grained mechanism used across the panel).
 */
import { Router } from 'express';
import { requirePermission } from '../middleware/auth.middleware.js';
import { getFunnelMetrics } from '../controllers/connectFunnel.controller.js';

const router = Router();

router.get('/funnel', ...requirePermission('business_metrics'), getFunnelMetrics);

export default router;
