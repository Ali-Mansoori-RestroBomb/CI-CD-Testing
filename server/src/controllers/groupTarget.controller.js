import ChainTarget from '../models/ChainTarget.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import { FINANCE_METRICS, financeMetric } from '../config/financeMetrics.js';
import { record, resolveActor } from '../services/chainAudit.service.js';
import { isChainMember } from '../middleware/groupPermissions.middleware.js';

/** The wire shape. Ids as strings so the client never handles a BSON type. */
export function targetPayload(doc) {
  return {
    id: String(doc._id),
    metric: doc.metric,
    scope: doc.scope,
    restaurantId: doc.restaurantId ? String(doc.restaurantId) : null,
    value: doc.value ?? null,
    pending: doc.pending
      ? {
          value: doc.pending.value,
          proposedByName: doc.pending.proposedByName || '',
          proposedAt: doc.pending.proposedAt || null,
          note: doc.pending.note || '',
        }
      : null,
    updatedByName: doc.updatedByName || '',
    updatedAt: doc.updatedAt || null,
  };
}

export async function listTargets(req, res, next) {
  try {
    const groupId = req.user?.groupId;
    if (!groupId) return res.status(404).json({ error: 'Group not found' });
    const rows = await ChainTarget.find({ groupId }).lean();
    res.json({ targets: rows.map(targetPayload), metrics: FINANCE_METRICS });
  } catch (err) { next(err); }
}

export async function upsertTarget(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.user?.groupId);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const { metric, scope, restaurantId, value, note } = req.body || {};
    const def = financeMetric(metric);
    if (!def) return res.status(400).json({ error: 'Unknown metric.' });
    if (scope !== 'chain' && scope !== 'branch') {
      return res.status(400).json({ error: "scope must be 'chain' or 'branch'." });
    }

    // Never trust a restaurantId from the body. Same check actGroupApproval
    // makes before touching an expense.
    let rid = null;
    if (scope === 'branch') {
      rid = String(restaurantId || '');
      const link = group.branches.find((b) => String(b.restaurantId) === rid);
      if (!link) return res.status(403).json({ error: 'Not a branch of your group.' });
      // A franchise unit the chain only has read access to. Same rejection,
      // same wording, as actGroupApproval — a chain-scope target still covers
      // this branch (resolveTargets doesn't consider access); only a per-branch
      // OVERRIDE is blocked.
      if (link.access !== 'full') return res.status(403).json({ error: 'This branch is view-only for your group account.' });
    }

    // Number(true) === 1, so a bare typeof guard is needed — Number() alone
    // would happily store a boolean as a valid target.
    if (typeof value === 'boolean') {
      return res.status(400).json({ error: 'A target must be a number of 0 or more.' });
    }
    const num = Number(value);
    if (value === null || value === '' || !Number.isFinite(num) || num < 0) {
      return res.status(400).json({ error: 'A target must be a number of 0 or more.' });
    }
    if (def.kind === 'ratio' && num > 100) {
      return res.status(400).json({ error: `${def.label} is a percentage — it cannot exceed 100.` });
    }

    const actor = await resolveActor(req);
    // The chain owner is anyone in group context who is NOT an executive.
    // requireChainOwner uses the same test; this is the read-only half of it.
    const isOwner = !isChainMember(req.user);
    const filter = { groupId: group._id, metric, scope, restaurantId: rid };

    const update = isOwner
      ? { $set: { value: num, pending: null, updatedBy: actor.id, updatedByName: actor.name } }
      : {
          $set: {
            pending: {
              value: num,
              proposedBy: actor.id,
              proposedByName: actor.name,
              proposedAt: new Date(),
              note: note || '',
            },
          },
        };

    const doc = await ChainTarget.findOneAndUpdate(filter, update, {
      new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true,
    });

    await record(req, {
      groupId: group._id,
      action: isOwner ? 'target.set' : 'target.proposed',
      target: { type: 'target', id: doc._id, label: def.label },
      amount: num,
      restaurantId: rid,
      note: note || '',
    });

    res.json({ ok: true, target: targetPayload(doc), status: isOwner ? 'active' : 'pending' });
  } catch (err) { next(err); }
}
