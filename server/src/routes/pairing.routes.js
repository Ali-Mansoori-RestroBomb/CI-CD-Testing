import express from 'express';
import rateLimit from 'express-rate-limit';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import {
  startPairing, claimPairing, getAgentVersion,
  startKdsPairing, claimKdsPairing,
} from '../controllers/pairing.controller.js';
import { getAgentAssignments } from '../controllers/agentAssignments.controller.js';
import { getBundleManifest, getBundleFile } from '../controllers/dashboardBundle.controller.js';

/**
 * Shared options for both claim endpoints' rate limiters. Each device kind gets its OWN
 * limiter instance built from this — a wedged print agent hammering /pair/claim must not
 * spend a kitchen screen's budget (or vice versa); they sit behind the same NAT IP in a
 * restaurant, so one shared instance would let either lock out the other.
 */
const CLAIM_RATE_LIMIT = {
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many_requests' },
};
const claimRateLimit = rateLimit(CLAIM_RATE_LIMIT);
const kdsClaimRateLimit = rateLimit(CLAIM_RATE_LIMIT);

/** Authenticated start — mounted under /api/v1/restaurants/me/print-agent in app.js */
export const restaurantPairingRouter = express.Router();
restaurantPairingRouter.post('/pair/start', requireOwnerOrManager, startPairing);

/** Public claim + version — mounted under /api/v1/print-agent in app.js */
export const publicPairingRouter = express.Router();
publicPairingRouter.post('/pair/claim', claimRateLimit, claimPairing);
publicPairingRouter.get('/version', getAgentVersion);
/**
 * The dashboard build, for a hub to serve during an outage. Unauthenticated for the
 * same reason /version is: an agent needs it before it can prove anything, and the
 * contents are the public dashboard bundle that any browser can already download.
 */
publicPairingRouter.get('/dashboard-bundle/manifest', getBundleManifest);
publicPairingRouter.get('/dashboard-bundle/file', getBundleFile);
/**
 * Not owner-authenticated: the caller is the agent itself, holding the agentToken
 * it was issued at pairing. It carries no owner session and cannot reach
 * /restaurants/me/*, but it still has to know which printer keys this restaurant
 * has before it can point them at physical printers. The controller authenticates
 * the token and returns names and keys only.
 */
publicPairingRouter.get('/assignments', getAgentAssignments);

/**
 * KDS pairing — deliberately its OWN routers, not appended to the print-agent ones above.
 * Pairing a kitchen screen is generalised away from print-agent pairing at the state-machine
 * level (see pairing.controller.js), but the two device kinds are still separate concepts on
 * the wire: mounted at /api/v1/restaurants/me/kds and /api/v1/kds in app.js.
 */
export const restaurantKdsRouter = express.Router();
restaurantKdsRouter.post('/pair/start', requireOwnerOrManager, startKdsPairing);

export const publicKdsRouter = express.Router();
publicKdsRouter.post('/pair/claim', kdsClaimRateLimit, claimKdsPairing);
