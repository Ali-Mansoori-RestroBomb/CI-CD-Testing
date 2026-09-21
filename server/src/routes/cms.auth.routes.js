import express from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate, requirePermission } from '../middleware/auth.middleware.js';
import { cmsLogin, changeAdminPassword, getMe } from '../controllers/auth.controller.js';
import { logoutSession } from '../controllers/sessions.controller.js';

/**
 * Sign-in for the website CMS app (cms-app/, cms.restrobomb.com), so the app
 * only ever calls /cms/*. Accounts are ordinary Admin records; who is admitted
 * is cmsAccess.js's call. Spec: docs/superpowers/specs/2026-09-20-cms-app-design.md.
 */
const router = express.Router();

// Same budget as the restaurant login in auth.routes.js, and off against the
// dev database for the same reason: hand-testing burns through it.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  skip: () => process.env.USE_DEV_DB === '1',
  message: { error: 'Too many login attempts. Please try again later.' },
});

router.post('/login', loginLimiter, cmsLogin);
// Admin tokens carry no Session row, so logoutSession just clears the cookie.
router.post('/logout', authenticate, logoutSession);
router.get('/me', authenticate, getMe);
// The dashboard's own change-password route is gated on `dashboard`, which a
// website-only admin never holds — without this one a new SEO account could
// not get past mustChangePassword.
router.patch('/password', ...requirePermission('content', 'content_publish'), changeAdminPassword);

export default router;
