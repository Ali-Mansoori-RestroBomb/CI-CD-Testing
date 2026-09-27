import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';

export { FORMER_STAFF_LABEL, displayNameFor } from '../utils/formerStaff.js';
import { displayNameFor } from '../utils/formerStaff.js';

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
