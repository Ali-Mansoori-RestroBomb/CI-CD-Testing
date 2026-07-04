import express from 'express';
import { requireSuperadmin } from '../middleware/auth.middleware.js';
import * as ctrl from '../controllers/whatsappAdmin.controller.js';

const router = express.Router();

// Platform WhatsApp number (sends the daily Pulse) + fleet-wide send stats.
router.post('/whatsapp/platform/link', requireSuperadmin, ctrl.linkPlatform);
router.get('/whatsapp/platform/qr', requireSuperadmin, ctrl.getPlatformQr);
router.get('/whatsapp/platform/status', requireSuperadmin, ctrl.getPlatformStatus);
router.delete('/whatsapp/platform/link', requireSuperadmin, ctrl.unlinkPlatform);
router.get('/whatsapp/stats', requireSuperadmin, ctrl.getStats);

export default router;
