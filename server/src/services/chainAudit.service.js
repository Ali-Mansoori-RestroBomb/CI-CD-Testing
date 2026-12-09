import mongoose from 'mongoose';
import ChainAuditLog from '../models/ChainAuditLog.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import GroupMember from '../models/GroupMember.js';
import { isChainOwner, isChainMember } from '../middleware/groupPermissions.middleware.js';

/** Platform roles. Anyone holding one is US, acting on a customer's chain. */
const ADMIN_ROLES = new Set(['root', 'superadmin', 'support', 'sales']);

/**
 * Who is acting, in a form the log can keep forever.
 *
 * Cached on the request: several handlers write more than one row, and this
 * costs a lookup for the two identities whose name is not in the token.
 */
export async function resolveActor(req) {
  if (req._chainActor) return req._chainActor;
  const u = req.user || {};
  let actor;

  if (ADMIN_ROLES.has(u.role)) {
    // Same source adminAudit.middleware.js uses. `displayName` is signed into
    // the admin token and carried through the req.user allow-list — it was in
    // neither until this feature needed it, which is why every platform audit
    // row historically showed an email address instead of a name.
    actor = { kind: 'superadmin', id: u.id || null, name: u.displayName || u.email || 'Platform admin', title: u.role || '' };
  } else if (isChainOwner(u)) {
    // kind stays 'owner' — the tier the actor acted as (spec 2026-10-04 §4.5);
    // the id and name are now the PERSON, not the chain.
    const oid = u.groupMemberId || u.id;
    const o = mongoose.isValidObjectId(oid)
      ? await GroupMember.findOne({ _id: oid, groupId: u.groupId, isOwner: true }).select('name email title').lean().catch(() => null)
      : null;
    if (o) {
      actor = { kind: 'owner', id: o._id, name: o.name || o.email || 'Chain owner', title: o.title || 'Owner' };
    } else {
      // No owner row (an unmigrated chain): the legacy single owner.
      const g = await RestaurantGroup.findById(u.groupId).select('owner.name owner.email').lean().catch(() => null);
      actor = { kind: 'owner', id: u.groupId || null, name: g?.owner?.name || g?.owner?.email || u.email || 'Chain owner', title: 'Owner' };
    }
  } else if (isChainMember(u)) {
    const m = await GroupMember.findById(u.groupMemberId || u.id).select('name title').lean().catch(() => null);
    actor = { kind: 'member', id: u.groupMemberId || u.id || null, name: m?.name || u.email || 'Chain member', title: m?.title || '' };
  } else if (u.groupId) {
    const g = await RestaurantGroup.findById(u.groupId).select('owner.name owner.email').lean().catch(() => null);
    actor = { kind: 'owner', id: u.groupId || null, name: g?.owner?.name || g?.owner?.email || u.email || 'Chain owner', title: 'Owner' };
  } else {
    // Neither a platform admin, nor a chain member, nor in any chain.
    //
    // The `owner` branch used to be the else, so a plain restaurant manager —
    // or an unauthenticated request — was labelled the chain OWNER. Nothing
    // could reach this today: every caller sits behind requireGroupContext or
    // requirePermission. But a log whose whole job is saying who acted must
    // not answer "the owner" when it does not know, and the next caller added
    // is exactly when that would start being wrong.
    actor = { kind: 'owner', id: null, name: u.email || 'Unknown', title: '' };
  }

  req._chainActor = actor;
  return actor;
}

/**
 * What actually moved between two tick lists.
 *
 * @returns {{added: string[], removed: string[]}|undefined} undefined when
 *   nothing changed — a rename must not appear as an access change, or the
 *   timeline fills with rows that say nothing and buries the ones that matter.
 */
export function diffPermissions(before, after) {
  if (before === undefined && after === undefined) return undefined;
  const b = new Set(before || []);
  const a = new Set(after || []);
  const added = [...a].filter((k) => !b.has(k)).sort();
  const removed = [...b].filter((k) => !a.has(k)).sort();
  if (!added.length && !removed.length) return undefined;
  return { added, removed };
}

/**
 * What moved in the per-branch grants.
 *
 * Branch grants are access. Widening one from 'view' to 'full' and handing the
 * holder `cash` inside it is a bigger change than most top-level ticks — and
 * before this existed, that edit recorded a row with no `changes` at all,
 * indistinguishable from a rename. "Who granted what" has to cover the grants
 * that actually let someone spend money.
 *
 * @returns {object|undefined} undefined when nothing moved.
 */
export function diffBranchGrants(before, after) {
  const key = (b) => String(b?.restaurantId || '');
  const B = new Map((before || []).map((b) => [key(b), b]));
  const A = new Map((after || []).map((b) => [key(b), b]));

  const added = [...A.values()].filter((b) => !B.has(key(b)))
    .map((b) => ({ restaurantId: key(b), access: b.access, role: b.role, permissions: b.permissions || [] }));
  const removed = [...B.values()].filter((b) => !A.has(key(b)))
    .map((b) => ({ restaurantId: key(b) }));

  const changed = [];
  for (const [k, a] of A) {
    const b = B.get(k);
    if (!b) continue;
    const entry = { restaurantId: k };
    if (b.access !== a.access) entry.access = { from: b.access, to: a.access };
    if (b.role !== a.role) entry.role = { from: b.role, to: a.role };
    const perms = diffPermissions(b.permissions, a.permissions);
    if (perms) entry.permissions = perms;
    if (Object.keys(entry).length > 1) changed.push(entry);
  }

  if (!added.length && !removed.length && !changed.length) return undefined;
  return {
    ...(added.length ? { added } : {}),
    ...(removed.length ? { removed } : {}),
    ...(changed.length ? { changed } : {}),
  };
}

/**
 * Stamp branch NAMES onto the row, beside the ids.
 *
 * Same reasoning that denormalises the actor's name: the log has to stay
 * readable after the thing it names is gone. A branch being detached or
 * renamed is likelier than an executive account being deleted, and without
 * this the timeline degrades to a bare ObjectId — the exact failure the actor
 * denormalisation exists to prevent.
 *
 * Ids are kept for linking; the client prefers the stored name and falls back
 * to the live branch list.
 *
 * Resolved here rather than in each writer, so no caller has to remember.
 */
async function withBranchNames(entry) {
  const ids = new Set();
  if (entry.restaurantId) ids.add(String(entry.restaurantId));
  for (const group of ['added', 'removed', 'changed']) {
    for (const b of entry.changes?.branches?.[group] || []) {
      if (b?.restaurantId) ids.add(String(b.restaurantId));
    }
  }
  if (!ids.size) return entry;

  const restos = await Restaurant.find({ _id: { $in: [...ids] } }).select('name').lean().catch(() => []);
  const nameOf = Object.fromEntries(restos.map((r) => [String(r._id), r.name]));
  if (!restos.length) return entry;

  const out = { ...entry };
  if (out.restaurantId) out.restaurantName = nameOf[String(out.restaurantId)] || '';
  if (out.changes?.branches) {
    const branches = { ...out.changes.branches };
    for (const group of ['added', 'removed', 'changed']) {
      if (!branches[group]) continue;
      branches[group] = branches[group].map((b) => ({ ...b, name: nameOf[String(b.restaurantId)] || '' }));
    }
    out.changes = { ...out.changes, branches };
  }
  return out;
}

/**
 * Write one row. NEVER throws.
 *
 * Refusing to deactivate a departing CFO because a log insert failed would be
 * a worse outcome than a missing row — and every action here already leaves
 * its own state behind, so the log is a convenience, not the evidence.
 */
export async function record(req, entry) {
  try {
    if (!entry?.groupId) return;
    const actor = await resolveActor(req);
    await ChainAuditLog.create({
      ...(await withBranchNames(entry)),
      actor,
      ip: req.ip || '',
      at: new Date(),
    });
  } catch (err) {
    // Surfaced, not silent — a log that quietly stops recording is worse than
    // one that never existed, because it looks like nothing happened.
    console.error('[chainAudit] failed to record', entry?.action, err?.message);
  }
}
