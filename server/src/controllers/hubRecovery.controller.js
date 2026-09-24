import Restaurant from '../models/Restaurant.js';
import { replayOpsFor } from './offline.controller.js';
import { hasPlanFeature } from '../config/plans.js';
import { resolveHubActors } from '../services/hubActor.service.js';

/**
 * Replay a hub's op-log from an uploaded file.
 *
 * The hub is the SOLE holder of ops punched on its own origin — IndexedDB is
 * per-origin, so the tablets cannot see them once they return to the cloud. If the
 * counter PC dies before it drains, a shift's takings exist in exactly one file. This
 * is the way back: hand `oplog.jsonl` to the dashboard.
 *
 * It goes through `replayOpsFor`, the same path the hub's own drain and the staff
 * replay use, so `OfflineOpAudit`'s unique index applies. Uploading the same file twice
 * cannot double the takings — which matters, because an owner who is not sure whether
 * it worked will try again.
 */
export async function recoverFromLog(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('flags plan settings owner.name owner.passwordHash').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    /**
     * `flags.offlineHub` is deliberately NOT checked here.
     *
     * The flag governs whether the counter PC may TAKE NEW ORDERS. This route takes
     * none: it hands back ops that were already punched and are sitting in a file.
     * Gating it on the flag made a rollback — the very thing the deploy runbook
     * recommends as the fastest way out of trouble — the act that stranded the
     * shift, because it closed this route and the hub's own drain
     * (`hubReplay.controller.js`) in the same stroke, and nothing told the owner
     * that turning the flag back on was the way in.
     *
     * The plan gate below stays, and so does everything that decides WHAT may be
     * applied: the route is owner-only (requireOwner, restaurant.routes.js), the
     * roster resolution below names the actor from the database, and
     * `OfflineOpAudit`'s unique (restaurantId, clientOpId) index still means a
     * second upload of the same file cannot double the takings.
     */
    if (!restaurant.plan?.isActive || !hasPlanFeature(restaurant, 'offlineMode')) {
      return res.status(403).json({ error: 'Offline mode is not enabled for this restaurant' });
    }
    if (!req.file?.buffer) return res.status(400).json({ error: 'Choose the oplog.jsonl file to upload' });

    const ops = [];
    let unreadable = 0;
    for (const raw of req.file.buffer.toString('utf8').split('\n')) {
      if (!raw.trim()) continue;
      let parsed;
      // A half-written final line is how a power cut ends this file. Count it, so the
      // owner learns something was lost rather than silently recovering less.
      try { parsed = JSON.parse(raw); } catch { unreadable += 1; continue; }
      // A drain marker carries only { clientOpId, seq, drainedAt } — not an op, and not
      // damage either, so skipping it silently is correct.
      if (!parsed?.clientOpId || !parsed?.opType) continue;
      ops.push(parsed);
    }

    /**
     * Attribution, resolved against the DATABASE roster — the same resolver the
     * hub-replay endpoint uses, so `op.staffRole` decides nothing here either.
     *
     * The one difference is what happens when an id does not resolve, and it is
     * deliberate. Hub replay REFUSES: its only credential is a device token, so an
     * unresolvable actor is a potential escalation. This route is owner-only
     * (requireOwner, restaurant.routes.js) and is the last way back for a shift's
     * takings after the counter PC died — often days later, by which time a member
     * of that shift may well have been deactivated. Refusing there would destroy
     * real orders to protect against an escalation that cannot happen: the owner
     * uploading the file already holds the ceiling role, so falling back to them
     * grants nothing, and attributing the punch to the person who recovered it is
     * honest rather than invented.
     */
    const roster = await resolveHubActors({ _id: restaurantId, owner: restaurant.owner }, ops.map((o) => o?.staffId));
    const results = await replayOpsFor(req, String(restaurantId), ops, {
      resolveActor: (op) => {
        const who = roster.get(op?.staffId ? String(op.staffId) : '');
        if (!who || who.error) return req.user;
        return { ...req.user, id: op.staffId ? String(op.staffId) : req.user?.id, role: who.role, name: who.name };
      },
    });
    res.json({
      recovered: results.filter((r) => r.status === 'applied').length,
      alreadyPresent: results.filter((r) => r.status === 'duplicate').length,
      failed: results.filter((r) => r.status === 'failed' || r.status === 'error').length,
      unreadable,
      results,
    });
  } catch (err) { next(err); }
}
