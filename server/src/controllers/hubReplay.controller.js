import Restaurant from '../models/Restaurant.js';
import { isDesignatedHub } from './hubSnapshot.controller.js';
import { replayOpsFor } from './offline.controller.js';
import { hasPlanFeature } from '../config/plans.js';
import { resolveHubActors } from '../services/hubActor.service.js';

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
 * for the whole request is wrong. Each op carries the acting staff member's own
 * `staffId` (stamped by the hub at write time, from their session — see
 * print-agent-desktop/src/hub/api.js), and that id is resolved against THIS
 * restaurant's active roster before anything is dispatched.
 *
 * The op's `staffRole` is deliberately not read. Identity comes from the database,
 * never from the payload: this endpoint's only credential is a token that sits in
 * plaintext in a counter PC's config file, so an op that could name its own role
 * would let whoever holds that token BE an owner — past createManualOrder's open-item
 * gate ("a field where you type your own price is how a POS gets robbed"), and into
 * the audit trail under someone else's name. Validating the claimed role against a
 * list would not fix that; a payload field would still be deciding who you are.
 *
 * An op whose `staffId` does not resolve to an active roster member is refused with
 * `status: 'error'` — the terminal, dead-lettering answer the agent's drain already
 * understands (print-agent-desktop/src/hub/drain.js parks it in
 * `oplog.deadletter.jsonl` and reports the count). Never retried in a loop, never
 * applied under a fallback identity, and never silent.
 */
/**
 * How long a machine that has just lost the hub role may keep delivering.
 *
 * Long enough to cover a shift plus the night: the case this exists for is the
 * owner moving the role to a new counter PC in the morning, with yesterday's
 * takings still undrained on the old one.
 */
export const HUB_DEMOTION_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Was this agent the hub until recently, and is it still inside the grace window?
 *
 * A demoted machine's op-log is the ONLY copy of the punches on it — IndexedDB is
 * per-origin, so the tablets that made them cannot see them from the cloud. Checking
 * `isDesignatedHub` alone meant the instant the owner designated a new hub, the old
 * one's drain 403ed and a shift's takings were stranded on a machine with no way to
 * deliver them. It holds those ops precisely because it WAS the hub when they were
 * punched.
 *
 * This widens only WHICH AGENT MAY DELIVER. Everything about what may be delivered
 * is unchanged: the plan gate below still runs, and every per-op check still runs —
 * the roster resolution in particular, so a demoted machine can deliver what it
 * holds and nothing more.
 *
 * Deliberately NOT folded into `isDesignatedHub`: that function also guards the
 * snapshot, which carries staff password hashes and belongs to the current hub
 * alone. A demoted machine may hand back what it holds; it may not be re-issued
 * the roster.
 */
export function isRecentlyDemotedHub(restaurant, agentToken, now = Date.now()) {
  const previous = restaurant?.hub?.previousAgentId;
  const demotedAt = restaurant?.hub?.demotedAt;
  if (!previous || !demotedAt) return false;
  const at = new Date(demotedAt).getTime();
  if (!Number.isFinite(at) || now - at > HUB_DEMOTION_GRACE_MS) return false;
  const agent = (restaurant.printAgents || []).find((a) => a.token === agentToken);
  return !!agent && agent.agentId === previous;
}

/**
 * May this agent hand back the ops it is holding?
 *
 * The distinction this function exists to draw: `flags.offlineHub` governs whether
 * a machine may TAKE NEW ORDERS. It must not govern whether takings already
 * recorded may be HANDED BACK.
 *
 * They used to be the same switch, and that made the flag a trap. The deploy
 * runbook names "turn the flag off" as the fastest rollback; an owner who does
 * that with an undrained shift on the counter PC used to close BOTH ways home at
 * once — this drain 403ed and `recoverFromLog`'s upload 403ed — leaving a file of
 * real orders that no route would accept and nothing anywhere to say that turning
 * the flag back on was the remedy. The op-log is the only copy: the tablets that
 * punched those orders wrote them to the HUB's origin, and IndexedDB is per-origin.
 *
 * `isDesignatedHub` is deliberately not the thing that changed. It also guards the
 * snapshot, which carries the staff roster's password hashes, and that must keep
 * requiring the flag: a machine may hand back what it holds without ever being
 * re-issued the roster. So the widening lives here, on the delivery path only.
 *
 * What is NOT widened, and is asserted in hubReplay.test.js:
 *   - the plan gate in `hubReplay` below (an inactive plan still refuses);
 *   - WHO may deliver — the agent must still be this restaurant's current hub or
 *     its recently demoted one, both resolved from the database;
 *   - the 24-hour grace, which still expires;
 *   - every per-op check, the roster resolution above all.
 */
export function mayHandBackHeldOps(restaurant, agentToken, now = Date.now()) {
  if (isDesignatedHub(restaurant, agentToken)) return true;
  // The flag-off case: the role never moved, so there is no `previousAgentId` to
  // fall back on — the machine simply stopped being allowed to be the hub while
  // still holding the shift. Matched the same way `isDesignatedHub` matches, minus
  // the flag.
  const designated = restaurant?.hub?.agentId;
  if (designated) {
    const agent = (restaurant.printAgents || []).find((a) => a.token === agentToken);
    if (agent && agent.agentId === designated) return true;
  }
  return isRecentlyDemotedHub(restaurant, agentToken, now);
}

export async function hubReplay(req, res, next) {
  try {
    const header = req.headers?.authorization || '';
    const agentToken = header.startsWith('Bearer ')
      ? header.slice(7).trim()
      : String(req.headers?.['x-agent-token'] || '').trim();
    if (!agentToken) return res.status(401).json({ error: 'agent token required' });

    // `owner.name`/`owner.passwordHash` ride along because the owner's roster row is
    // this document, not a Staff row — resolveHubActors needs them to decide whether
    // an op attributed to the owner is attributed to somebody who can actually sign in.
    // Nothing else off `owner` is selected: it also holds otpCode and otpExpiresAt.
    const restaurant = await Restaurant.findOne(
      { $or: [{ 'printAgents.token': agentToken }, { printAgentToken: agentToken }] },
      'flags hub printAgents plan settings owner.name owner.passwordHash',
    ).lean();
    if (!restaurant) return res.status(401).json({ error: 'unknown agent token' });
    if (!mayHandBackHeldOps(restaurant, agentToken)) {
      return res.status(403).json({ error: 'this device is not the designated hub' });
    }
    if (!restaurant.plan?.isActive || !hasPlanFeature(restaurant, 'offlineMode')) {
      return res.status(403).json({ error: 'offline mode is not enabled for this restaurant' });
    }

    // The BASE actor every dispatched op's user object is spread over — carries
    // only restaurantId. `resolveActor` below names the real person PER OP, so no
    // punch here is ever actually attributed to this placeholder.
    const base = { restaurantId: String(restaurant._id) };

    const ops = Array.isArray(req.body?.ops) ? req.body.ops : [];
    // One roster query for the whole batch. A drained shift is up to a hundred ops
    // from a handful of people.
    const roster = await resolveHubActors(restaurant, ops.map((o) => o?.staffId));

    const results = [];
    const attributed = [];
    const actors = new Map();
    for (const op of ops) {
      const staffId = op?.staffId ? String(op.staffId) : '';
      if (!staffId) {
        // Every op this hub accepts is stamped with the acting staff member's id
        // at write time, from their SESSION — never from a request body a client
        // could spoof (POST /hub/ops, requireWriteRole, print-agent-desktop/src/
        // hub/api.js). An op reaching here without one is refused outright rather
        // than silently attributed to the owner.
        results.push({ clientOpId: op?.clientOpId || null, status: 'error', error: 'missing staffId' });
        continue;
      }
      const who = roster.get(staffId);
      if (!who || who.error) {
        results.push({ clientOpId: op?.clientOpId || null, status: 'error', error: who?.error || 'unknown staffId' });
        continue;
      }
      // `role` from the roster row, NOT from op.staffRole, which is not read at all.
      actors.set(staffId, { ...base, id: staffId, role: who.role, name: who.name });
      attributed.push(op);
    }

    const dispatched = await replayOpsFor(
      { ...req, body: { ops: attributed }, user: base }, String(restaurant._id), attributed,
      { resolveActor: (op) => actors.get(op?.staffId ? String(op.staffId) : '') || null },
    );
    res.json({ results: [...results, ...dispatched] });
  } catch (err) { next(err); }
}
