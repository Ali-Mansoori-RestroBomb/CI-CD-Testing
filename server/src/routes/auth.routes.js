import express from 'express';
import rateLimit from 'express-rate-limit';
import * as authController from '../controllers/auth.controller.js';
import { authenticate, requireOwner } from '../middleware/auth.middleware.js';

/**
 * Off against the dev database only.
 *
 * `USE_DEV_DB=1` is what `npm run dev` sets to force the isolated
 * restrobomb_test DB; production never sets it, and if it somehow did, the
 * server would be talking to the test database and a rate limit would be the
 * least of it. Hand-testing sign-in burns through ten attempts in a minute —
 * doubly so now that an ambiguous login costs two round-trips.
 */
const devOnlySkip = () => process.env.USE_DEV_DB === '1';

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  skip: devOnlySkip,
  message: { error: 'Too many login attempts. Please try again later.' },
});
const otpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  skip: devOnlySkip,
  message: { error: 'Too many password reset attempts. Please try again later.' },
});

const router = express.Router();

/**
 * Self-serve signup is closed.
 *
 * Restaurants are provisioned by superadmin (which creates them directly, not
 * through this controller), so an open register endpoint let anyone mint a
 * restaurant nobody was supporting. The controller is kept — it is still the
 * one place that knows how to build a restaurant from an owner's details — so
 * re-opening this is a one-line change if self-serve ever comes back.
 */
router.post('/register', (req, res) =>
  res.status(403).json({ error: 'New restaurants are set up by RestroBomb. Please contact support.' })
);
router.post('/login', loginLimiter, authController.login);
router.post('/forgot-password', otpLimiter, authController.requestPasswordReset);
router.post('/reset-password', otpLimiter, authController.resetPasswordWithOtp);
router.post('/owner/set-password', ...requireOwner, authController.setOwnerPassword);
router.post('/superadmin/login', authController.superadminLogin);
router.post('/kitchen/login', authController.kitchenLogin);
router.get('/me', authenticate, authController.getMe);
router.get('/socket-token', authenticate, authController.getSocketToken);

export default router;
