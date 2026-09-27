import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';

/**
 * What HR screens call someone whose `Staff` login no longer exists.
 *
 * "Remove" in Team settings hard-deletes the Staff document, but the person's
 * `StaffEmployment`, their attendance rows and their pay lines all outlive it
 * — they are history, and payroll owes on them. Every screen that joined those
 * rows to a name through `Staff` alone came back empty-handed and fell back to
 * a generic label or, on the payroll page, the raw ObjectId (BUG-022/023).
 *
 * Resolution order: the live Staff name (deactivated logins included — a
 * disabled account still has a name) → the `formerName` snapshot written onto
 * StaffEmployment at removal → this label. Never an id.
 */
export const FORMER_STAFF_LABEL = 'Former staff member';

/**
 * Pure. `staff` is the Staff doc or null/undefined when it was deleted;
 * `employment` the StaffEmployment (may be null); `snapshot` any other stored
 * copy of the name (e.g. a pay line computed while they still existed).
 */
export function displayNameFor({ staff, employment, snapshot } = {}) {
  if (staff) return { name: staff.name || '', former: false };
  const kept = [employment?.formerName, snapshot]
    .map((v) => String(v || '').trim())
    .find((v) => v && v !== FORMER_STAFF_LABEL);
  return { name: kept || FORMER_STAFF_LABEL, former: true };
}

/**
 * Map<staffIdString, { name, former }> for the given ids, scoped to one
 * restaurant. Read-only.
 */
export async function resolveStaffNames(restaurantId, staffIds) {
  const ids = [...new Set((staffIds || []).map(String))];
  const out = new Map();
  if (!ids.length) return out;
  const [staff, employments] = await Promise.all([
    Staff.find({ restaurantId, _id: { $in: ids } }).select('name').lean(),
    StaffEmployment.find({ restaurantId, staffId: { $in: ids } }).select('staffId formerName').lean(),
  ]);
  const staffById = new Map(staff.map((s) => [String(s._id), s]));
  const empById = new Map(employments.map((e) => [String(e.staffId), e]));
  for (const id of ids) {
    out.set(id, displayNameFor({ staff: staffById.get(id), employment: empById.get(id) }));
  }
  return out;
}
