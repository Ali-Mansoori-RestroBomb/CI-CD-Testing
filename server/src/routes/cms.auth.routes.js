import express from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate, requirePermission, useCmsSession } from '../middleware/auth.middleware.js';
import { cmsLogin, changeAdminPassword, getMe } from '../controllers/auth.controller.js';
import { clearAuthCookie, CMS_AUTH_COOKIE } from '../services/cookieAuth.js';

/**
 * Sign-in for the website CMS app (cms-app/, cms.restrobomb.com), so the app
 * only ever calls /cms/*. Accounts are ordinary Admin records; who is admitted
 * is cmsAccess.js's call. Spec: docs/superpowers/specs/2026-09-20-cms-app-design.md.
 */
const router = express.Router();
router.use(useCmsSession);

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
// Clears only the CMS session, so a dashboard session in the same browser
// survives. No authenticate: signing out must work with an expired token too.
router.post('/logout', (req, res) => {
  clearAuthCookie(res, CMS_AUTH_COOKIE);
  res.json({ success: true });
});
router.get('/me', authenticate, getMe);
// The dashboard's own change-password route is gated on `dashboard`, which a
// website-only admin never holds — without this one a new SEO account could
// not get past mustChangePassword.
router.patch('/password', ...requirePermission('content', 'content_publish'), changeAdminPassword);

export default router;
