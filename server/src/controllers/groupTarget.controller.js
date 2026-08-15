import mongoose from 'mongoose';
import ChainTarget from '../models/ChainTarget.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import { financeMetric } from '../config/financeMetrics.js';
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
    // The metric registry itself is served client-side from
    // client/src/config/financeMetrics.js — the client never reads it off this
    // response, so it isn't echoed back here.
    res.json({ targets: rows.map(targetPayload) });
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

/**
 * The owner's ruling on an executive's proposal.
 *
 * Owner-only and NOT gated by `finance:approve`: the CFO holds that permission
 * for expenses, so reusing it here would let them approve their own target
 * changes. See OWNER_ONLY in config/groupModules.js and requireChainOwner.
 */
export async function decideTarget(req, res, next) {
  try {
    const groupId = req.user?.groupId;
    if (!groupId) return res.status(404).json({ error: 'Group not found' });

    const { action, note } = req.body || {};
    if (action !== 'approve' && action !== 'reject') {
      return res.status(400).json({ error: "action must be 'approve' or 'reject'." });
    }

    const actor = await resolveActor(req);
    // Filtered on an OPEN proposal, so two tabs deciding at once produce exactly
    // one winner and one honest 404 — never two audit rows for one decision.
    // Same first-to-ack shape as actGroupApproval and the print-job queue.
    const filter = { _id: req.params.tid, groupId, pending: { $ne: null } };

    let doc;
    let amount;
    if (action === 'approve') {
      // Pipeline-style updates ($set as an array element) skip Mongoose's
      // schema-based casting entirely — unlike the plain-object $set upsertTarget
      // uses, a raw string here would be written to an ObjectId field as a
      // STRING, silently, with no error. Cast explicitly.
      const actorId = actor.id ? new mongoose.Types.ObjectId(actor.id) : null;
      // An aggregation-pipeline update so the promoted value comes from the
      // document itself. Reading pending.value first and writing it back would
      // approve a STALE number if a fresh proposal landed in between.
      doc = await ChainTarget.findOneAndUpdate(
        filter,
        [{ $set: { value: '$pending.value', pending: null, updatedBy: actorId, updatedByName: actor.name } }],
        { new: true }
      );
      amount = doc?.value;
    } else {
      // new:false returns the PRE-image, which still carries the proposal — so
      // the audit records exactly the number that was rejected, with no
      // separate read to go stale. Also re-stamps updatedBy/updatedByName: the
      // row DID change (its updatedAt moves) and the owner IS who changed it —
      // leaving those fields pointing at whoever last approved would attribute
      // this reject's timestamp to the wrong person on the console. Unlike the
      // approve branch above, this is a plain-object $set, so Mongoose casts
      // actor.id to ObjectId itself — no explicit cast needed here.
      doc = await ChainTarget.findOneAndUpdate(
        filter,
        { $set: { pending: null, updatedBy: actor.id, updatedByName: actor.name } },
        { new: false }
      );
      amount = doc?.pending?.value;
    }
    if (!doc) return res.status(404).json({ error: 'No open proposal for that target.' });

    const def = financeMetric(doc.metric);
    await record(req, {
      groupId,
      action: action === 'approve' ? 'target.approved' : 'target.rejected',
      target: { type: 'target', id: doc._id, label: def?.label || doc.metric },
      amount,
      restaurantId: doc.restaurantId || null,
      note: note || '',
    });

    const fresh = action === 'approve' ? doc : await ChainTarget.findById(doc._id);
    res.json({ ok: true, target: fresh ? targetPayload(fresh) : null, status: action === 'approve' ? 'active' : 'unchanged' });
  } catch (err) { next(err); }
}

/** Removing a target is the owner's call — an executive may propose, not clear. */
export async function deleteTarget(req, res, next) {
  try {
    const groupId = req.user?.groupId;
    if (!groupId) return res.status(404).json({ error: 'Group not found' });

    // groupId in the FILTER, not checked afterwards: another chain's id must
    // miss, not match-then-fail.
    const doc = await ChainTarget.findOneAndDelete({ _id: req.params.tid, groupId });
    if (!doc) return res.status(404).json({ error: 'Target not found.' });

    const def = financeMetric(doc.metric);
    await record(req, {
      groupId,
      action: 'target.cleared',
      target: { type: 'target', id: doc._id, label: def?.label || doc.metric },
      amount: doc.value ?? undefined,
      restaurantId: doc.restaurantId || null,
    });

    res.json({ ok: true, id: String(doc._id) });
  } catch (err) { next(err); }
}
