import express from 'express';
import rateLimit from 'express-rate-limit';
import * as googleBusinessController from '../controllers/googleBusiness.controller.js';

/**
 * Public Google OAuth callback. Google redirects the owner's browser here after
 * consent. Auth is carried by the encrypted `state` (not a session), so this
 * endpoint is unauthenticated — hence rate-limited.
 * Mounted at /api/v1/marketing → GET /api/v1/marketing/google/callback
 */
const router = express.Router();

const callbackLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false });

router.get('/google/callback', callbackLimiter, googleBusinessController.callback);

export default router;
