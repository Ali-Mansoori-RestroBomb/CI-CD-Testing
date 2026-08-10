import ChainAuditLog from '../models/ChainAuditLog.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import GroupMember from '../models/GroupMember.js';
import { isChainMember } from '../middleware/groupPermissions.middleware.js';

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
      ...entry,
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
