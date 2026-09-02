import Restaurant from '../models/Restaurant.js';
import { isDesignatedHub } from './hubSnapshot.controller.js';
import { replayOpsFor } from './offline.controller.js';
import { hasPlanFeature } from '../config/plans.js';

/**
 * Replay a hub's op-log into the cloud, authenticated by the AGENT's token.
 *
 * The staff replay route (`POST /restaurants/:rid/offline/replay`) is gated on a staff
 * JWT, which a hub does not have and cannot get: it authenticates staff locally against
 * a snapshot, and during an outage there is nothing to mint a cloud token from. The
 * agent token is the only credential the cloud already trusts from that machine.
 *
 * Everything past authentication is the SAME code path as the staff replay — the same
 * dispatch into the real controllers, the same OfflineOpAudit dedupe, the same terminal
 * classification. A second implementation of replay is the one thing that could
 * reintroduce duplicate orders, which is the failure this whole design exists to avoid.
 */
export async function hubReplay(req, res, next) {
  try {
    const header = req.headers?.authorization || '';
    const agentToken = header.startsWith('Bearer ')
      ? header.slice(7).trim()
      : String(req.headers?.['x-agent-token'] || '').trim();
    if (!agentToken) return res.status(401).json({ error: 'agent token required' });

    const restaurant = await Restaurant.findOne(
      { $or: [{ 'printAgents.token': agentToken }, { printAgentToken: agentToken }] },
      'flags hub printAgents plan settings',
    ).lean();
    if (!restaurant) return res.status(401).json({ error: 'unknown agent token' });
    if (!isDesignatedHub(restaurant, agentToken)) {
      return res.status(403).json({ error: 'this device is not the designated hub' });
    }
    if (!restaurant.plan?.isActive || !hasPlanFeature(restaurant, 'offlineMode')) {
      return res.status(403).json({ error: 'offline mode is not enabled for this restaurant' });
    }

    // The synthetic user the shared dispatch path expects. The hub acts for the shop,
    // not for a person: an op already carries the deviceId that produced it.
    const actor = { restaurantId: String(restaurant._id), id: String(restaurant._id), role: 'owner' };
    const results = await replayOpsFor({ ...req, user: actor }, String(restaurant._id));
    res.json({ results });
  } catch (err) { next(err); }
}
