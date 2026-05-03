import crypto from 'crypto';
import Restaurant from '../models/Restaurant.js';
import { decryptDynoToken } from '../utils/dynoToken.js';
import { hasPlanFeature } from '../config/plans.js';

/**
 * Express middleware: extracts `:token` URL param, verifies, sets `req.restaurant`.
 * Returns 401 on invalid/revoked token; 403 on disabled integration or plan feature off.
 */
export async function verifyDynoToken(req, res, next) {
  const token = req.params.token;
  if (!token) return res.status(401).json({ error: 'missing token' });

  let claims;
  try {
    claims = decryptDynoToken(token);
  } catch {
    return res.status(401).json({ error: 'invalid token' });
  }

  const restaurant = await Restaurant.findById(claims.rid)
    .select('integrations.dyno plan name slug settings.aggregator')
    .lean();
  if (!restaurant) return res.status(401).json({ error: 'invalid token' });

  const stored = restaurant.integrations?.dyno?.tokenSecret;
  if (!stored) return res.status(401).json({ error: 'invalid token' });

  let secMatch = false;
  try {
    secMatch =
      stored.length === claims.sec.length &&
      crypto.timingSafeEqual(Buffer.from(stored), Buffer.from(claims.sec));
  } catch {
    secMatch = false;
  }
  if (!secMatch) return res.status(401).json({ error: 'invalid token' });

  if (!restaurant.integrations.dyno.enabled) {
    return res.status(403).json({ error: 'dyno integration disabled' });
  }
  if (!hasPlanFeature(restaurant, 'aggregatorSync')) {
    return res.status(403).json({ error: 'aggregatorSync feature not enabled' });
  }

  // Fire-and-forget update — don't slow webhook hot path
  Restaurant.updateOne(
    { _id: restaurant._id },
    { $set: { 'integrations.dyno.tokenLastUsedAt': new Date() } }
  ).catch(() => {});

  req.restaurant = restaurant;
  req.aggregatorContext = { restaurantId: restaurant._id, ridString: claims.rid };
  next();
}
