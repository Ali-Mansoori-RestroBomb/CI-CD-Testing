import mongoose from 'mongoose';
import Staff from '../models/Staff.js';

/**
 * Who an op-log op's `staffId` actually is — according to the DATABASE.
 *
 * The hub-replay endpoint's only credential is the AGENT token: plaintext in a
 * config file on a counter PC, and the same token every store already uses for
 * printing. Before that endpoint existed, holding it could only make a printer
 * print. The moment an op's own `staffRole` was allowed to name the actor, it
 * also bought whatever role the payload claimed — `owner`, say, which walks
 * past createManualOrder's open-item gate ("a field where you type your own
 * price is how a POS gets robbed") and writes a falsified name into the audit
 * trail.
 *
 * So `op.staffRole` is not validated here. It is IGNORED. The role comes from
 * the roster row `op.staffId` resolves to, or the op is refused. Validating the
 * claim against a list would leave the shape of the bug in place — a payload
 * field still deciding who you are, just from a shorter menu.
 *
 * The refusals mirror `requireWriteRole` (print-agent-desktop/src/hub/api.js),
 * the gate the hub itself applies at `POST /hub/ops`, because the cloud must not
 * accept on replay what the hub would have refused at write time.
 */

/**
 * Roles that may punch or print through the hub. Mirrors `WRITE_ROLES` in
 * print-agent-desktop/src/hub/ops.js — keep the two in step.
 */
export const HUB_WRITE_ROLES = new Set(['owner', 'manager', 'supervisor', 'cashier', 'captain']);

/**
 * Resolve a batch's distinct `staffId`s against this restaurant's active roster.
 *
 * One query for the whole batch, not one per op: a drained shift arrives as up
 * to a hundred ops from a handful of people.
 *
 * @param {object} restaurant a lean Restaurant carrying at least `_id` and
 *   `owner.name` / `owner.passwordHash`
 * @param {Array<string>} staffIds the ids the batch claims, in any order
 * @returns {Promise<Map<string, {role: string, name?: string} | {error: string}>>}
 *   keyed by the id as a string. An entry with `error` is a REFUSAL: the op must
 *   not be applied under any other identity.
 */
export async function resolveHubActors(restaurant, staffIds) {
  const out = new Map();
  const wanted = [...new Set((staffIds || []).filter(Boolean).map(String))];
  if (wanted.length === 0) return out;

  const notOnRoster = (id) => `staffId ${id} is not on this restaurant's active roster`;
  const ownerRowId = String(restaurant?._id || '');
  const lookup = [];

  for (const id of wanted) {
    if (id && id === ownerRowId) {
      // The owner is not a Staff row. Their roster row id IS the restaurant's own
      // `_id` — see buildSnapshot in hubSnapshot.controller.js, which pushes them
      // onto the hub's roster under exactly that id — and they are on it only if
      // they can actually sign in, which is the same condition buildSnapshot uses.
      if (restaurant?.owner?.passwordHash) out.set(id, { role: 'owner', name: restaurant.owner?.name });
      else out.set(id, { error: notOnRoster(id) });
      continue;
    }
    // Guarded before the query, not after: an id like the review's own
    // proof-of-concept `"anything"` is not castable, and letting it reach the
    // `$in` throws a CastError that would 500 the whole drain — every honest op
    // in the batch with it.
    if (!mongoose.Types.ObjectId.isValid(id)) { out.set(id, { error: notOnRoster(id) }); continue; }
    lookup.push(id);
  }

  if (lookup.length > 0) {
    const rows = await Staff.find({
      _id: { $in: lookup }, restaurantId: restaurant._id, isActive: true,
    }).select('name role permissions customRoleId').lean();
    const byId = new Map(rows.map((s) => [String(s._id), s]));

    for (const id of lookup) {
      const row = byId.get(id);
      // Covers a staff member of ANOTHER restaurant, a deleted one, and one
      // deactivated since the punch. All the same answer: not ours, not active,
      // not an identity this cloud will act as.
      if (!row) { out.set(id, { error: notOnRoster(id) }); continue; }
      if (row.role === 'custom' || row.customRoleId) {
        // The hub refuses these because the CustomRole preset is not in the
        // snapshot. The cloud refuses them for the mirror-image reason: the actor
        // it would build carries the BASE role and no permissions, so a restricted
        // person would be dispatched as an unrestricted one (#28's whole point is
        // that a preset RESTRICTS).
        out.set(id, { error: `staffId ${id} is on a custom role preset, whose restrictions this replay cannot evaluate` });
        continue;
      }
      if (Array.isArray(row.permissions) && row.permissions.length > 0) {
        out.set(id, { error: `staffId ${id} has module permissions this replay cannot evaluate` });
        continue;
      }
      if (!HUB_WRITE_ROLES.has(row.role)) {
        out.set(id, { error: `role '${row.role}' cannot punch or print` });
        continue;
      }
      out.set(id, { role: row.role, name: row.name });
    }
  }

  return out;
}
