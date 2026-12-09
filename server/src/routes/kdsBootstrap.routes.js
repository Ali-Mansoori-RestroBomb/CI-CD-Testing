import express from 'express';
import { allowKdsDevice } from '../middleware/deviceAuth.middleware.js';
import { getKdsBootstrap } from '../controllers/kdsBootstrap.controller.js';

/**
 * Devices only — a staff JWT gets 401 here.
 *
 * `allowKdsDevice` never rejects by design (it is mounted in front of user-auth
 * routes, where rejecting would break them for staff), so the refusal has to live
 * on this side of it. Unlike the eight order routes, this one is NOT a
 * device-or-user branch: a human already has `/restaurants/me`, which returns
 * strictly more, so there is nothing here for them and every extra caller is
 * surface we would have to reason about.
 *
 * `kdsScreenOr` is deliberately not used: its tenant check keys off a
 * `:restaurantId` route param and fails closed without one. This route has no
 * such param on purpose — the outlet comes from the token.
 */
function requireKdsDevice(req, res, next) {
  if (!req.device) return res.status(401).json({ error: 'This screen is not paired' });
  return next();
}

/** Mounted at /api/v1/kds in app.js, beside the public claim route. */
export const kdsBootstrapRouter = express.Router();
kdsBootstrapRouter.get('/bootstrap', allowKdsDevice, requireKdsDevice, getKdsBootstrap);
