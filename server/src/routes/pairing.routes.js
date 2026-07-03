import express from 'express';
import rateLimit from 'express-rate-limit';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { startPairing, claimPairing, getAgentVersion } from '../controllers/pairing.controller.js';

const claimRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many_requests' },
});

/** Authenticated start — mounted under /api/v1/restaurants/me/print-agent in app.js */
export const restaurantPairingRouter = express.Router();
restaurantPairingRouter.post('/pair/start', requireOwnerOrManager, startPairing);

/** Public claim + version — mounted under /api/v1/print-agent in app.js */
export const publicPairingRouter = express.Router();
publicPairingRouter.post('/pair/claim', claimRateLimit, claimPairing);
publicPairingRouter.get('/version', getAgentVersion);
