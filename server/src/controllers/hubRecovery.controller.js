import Restaurant from '../models/Restaurant.js';
import { replayOpsFor } from './offline.controller.js';
import { hasPlanFeature } from '../config/plans.js';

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
    const restaurant = await Restaurant.findById(restaurantId).select('flags plan settings').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (!restaurant.flags?.offlineHub) {
      return res.status(403).json({ error: 'Offline hub is not enabled for this restaurant' });
    }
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

    // trustOpActor: true — this route is owner-only (requireOwner, restaurant.routes.js)
    // and replays the hub's own genuine op-log file, whose staffId/staffRole were
    // stamped by the hub at write time from real sessions, the same as the drain this
    // recovers for. There is no lower-privileged caller here for a doctored file to
    // escalate through — the owner uploading it already holds the ceiling role.
    const results = await replayOpsFor(req, String(restaurantId), ops, { trustOpActor: true });
    res.json({
      recovered: results.filter((r) => r.status === 'applied').length,
      alreadyPresent: results.filter((r) => r.status === 'duplicate').length,
      failed: results.filter((r) => r.status === 'failed' || r.status === 'error').length,
      unreadable,
      results,
    });
  } catch (err) { next(err); }
}
