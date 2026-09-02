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
 *
 * The agent token authenticates the DEVICE, not a person — but a batch here can carry
 * ops from several different staff members punched over one shift, so a single actor
 * for the whole request is wrong. Each op is required to carry the acting staff
 * member's own `staffId`/`staffRole` (stamped by the hub at write time, from their
 * session — see print-agent-desktop/src/hub/api.js) and is refused, not silently
 * attributed to the owner, if it carries neither: `dispatchOp`'s `actorFor`
 * (offline.controller.js) then builds the actual per-op actor from it, so the write
 * this op performs sees the real staff member's role — including any module
 * permissions restriction the owner placed on them — not a blanket owner escalation.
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

    // The BASE actor every dispatched op's user object is spread over — carries
    // only restaurantId. dispatchOp's actorFor (offline.controller.js) overrides
    // id/role PER OP from that op's own staffId/staffRole, so no punch here is
    // ever actually attributed to this placeholder.
    const actor = { restaurantId: String(restaurant._id) };

    const ops = Array.isArray(req.body?.ops) ? req.body.ops : [];
    const results = [];
    const attributed = [];
    for (const op of ops) {
      if (!op?.staffId || !op?.staffRole) {
        // Every op this hub accepts is stamped with the acting staff member's id
        // and role at write time, from their SESSION — never from a request
        // body a client could spoof (POST /hub/ops, requireWriteRole,
        // print-agent-desktop/src/hub/api.js). An op reaching here with neither
        // is refused outright rather than silently attributed to the owner: a
        // hub write must never be able to escalate its own audit trail, or
        // bypass a restriction the owner placed on the actual staff member's
        // module permissions, just by omitting who made it.
        results.push({ clientOpId: op?.clientOpId || null, status: 'error', error: 'missing staffId/staffRole' });
        continue;
      }
      attributed.push(op);
    }

    // trustOpActor: true — requireWriteRole (print-agent-desktop/src/hub/api.js) already
    // verified the session server-side before this op's staffId/staffRole were stamped,
    // so this is not client-supplied JSON the way it would be on the direct staff
    // replay route.
    const dispatched = await replayOpsFor(
      { ...req, body: { ops: attributed }, user: actor }, String(restaurant._id), attributed, { trustOpActor: true },
    );
    res.json({ results: [...results, ...dispatched] });
  } catch (err) { next(err); }
}
