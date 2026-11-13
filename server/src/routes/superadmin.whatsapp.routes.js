import express from 'express';
import { requirePermission } from '../middleware/auth.middleware.js';
import * as ctrl from '../controllers/whatsappAdmin.controller.js';

const router = express.Router();

// Platform WhatsApp number (sends the daily Pulse) + fleet-wide send stats.
router.post('/whatsapp/platform/link', ...requirePermission('platform_health'), ctrl.linkPlatform);
router.get('/whatsapp/platform/qr', ...requirePermission('platform_health'), ctrl.getPlatformQr);
router.get('/whatsapp/platform/status', ...requirePermission('platform_health'), ctrl.getPlatformStatus);
router.delete('/whatsapp/platform/link', ...requirePermission('platform_health'), ctrl.unlinkPlatform);
router.get('/whatsapp/stats', ...requirePermission('platform_health'), ctrl.getStats);

export default router;
