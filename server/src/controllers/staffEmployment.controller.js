import Staff from '../models/Staff.js';
import StaffEmployment, { WAGE_BASES, EMPLOYMENT_TYPES } from '../models/StaffEmployment.js';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Wage figures are OWNER-ONLY, and this projection is why.
 *
 * The permission model cannot express it: ticking `hr:view` grants every GET in
 * the module, so there is no tick that shows a manager the team list while
 * hiding the wage column. It has to be a role gate here.
 */
const WAGE_FIELDS = ['wageBasis', 'wageAmount'];

function visibleEmployment(emp, role) {
  if (!emp) return null;
  const out = { ...emp };
  delete out._id;
  delete out.__v;
  if (role !== 'owner') for (const f of WAGE_FIELDS) delete out[f];
  return out;
}

function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function listPeople(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const [staff, employments] = await Promise.all([
      Staff.find({ restaurantId })
        .select('name role phone email isActive deactivatedAt')
        .sort({ name: 1 })
        .lean(),
      StaffEmployment.find({ restaurantId }).lean(),
    ]);
    const byStaffId = new Map(employments.map((e) => [String(e.staffId), e]));

    /**
     * Deactivated staff stay listed IF they have an employment record.
     *
     * Disabling a login and leaving the job are separate facts, and this page
     * is the only place the second one can be recorded. Filtering on
     * `isActive` hid departed employees the moment their login was disabled,
     * so `exitedOn` could never be set and they stayed permanently employed —
     * appearing on every future register. A disabled login that was never set
     * up as an employee is just an old account, and stays out.
     */
    return res.json(
      staff
        .filter((s) => s.isActive !== false || byStaffId.has(String(s._id)))
        .map((s) => ({
          staffId: s._id,
          name: s.name || '',
          role: s.role,
          isActive: s.isActive !== false,
          deactivatedAt: s.deactivatedAt ?? null,
          employment: visibleEmployment(byStaffId.get(String(s._id)), req.user?.role),
        }))
    );
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

export async function upsertEmployment(req, res, next) {
  try {
    // Write-side enforcement — visibleEmployment() only redacts the response;
    // without this, a non-owner cannot read a colleague's wage but could
    // still forge one. Comparison fails CLOSED: a missing/unexpected role is
    // not owner, same style as the read-side check in visibleEmployment().
    if (req.user?.role !== 'owner') {
      return res.status(403).json({ error: 'Only the owner can change employment details' });
    }

    const restaurantId = assertRestaurantMatch(req);
    const { staffId } = req.params;

    // Scoped lookup — a staffId from another restaurant must not resolve.
    const person = await Staff.findOne({ _id: staffId, restaurantId }).select('_id').lean();
    if (!person) return res.status(404).json({ error: 'No such team member' });

    const b = req.body || {};
    if (!WAGE_BASES.includes(b.wageBasis)) {
      return res.status(400).json({ error: `wageBasis must be one of ${WAGE_BASES.join(', ')}` });
    }
    if (!Number.isFinite(b.wageAmount) || b.wageAmount < 0) {
      return res.status(400).json({ error: 'wageAmount must be a number 0 or more' });
    }
    for (const key of ['dutyStart', 'dutyEnd']) {
      if (!HHMM.test(String(b[key] || ''))) return res.status(400).json({ error: `${key} must be HH:mm` });
    }
    if (b.employmentType && !EMPLOYMENT_TYPES.includes(b.employmentType)) {
      return res.status(400).json({ error: 'employmentType is not valid' });
    }
    for (const key of ['joinedOn', 'exitedOn']) {
      if (b[key] != null && Number.isNaN(new Date(b[key]).getTime())) {
        return res.status(400).json({ error: `${key} must be a valid date` });
      }
    }
    // An inverted pair is not merely bad data: isEmployedOn (attendancePrefill.service.js)
    // reads exitedOn < joinedOn as "never employed", so this person silently vanishes
    // from every attendance register and is paid nothing, with no error anywhere.
    if (b.joinedOn != null && b.exitedOn != null && new Date(b.exitedOn).getTime() < new Date(b.joinedOn).getTime()) {
      return res.status(400).json({ error: 'exitedOn must not be before joinedOn' });
    }

    const update = {
      restaurantId,
      staffId,
      designation: b.designation ?? '',
      employmentType: b.employmentType || 'full_time',
      joinedOn: b.joinedOn ? new Date(b.joinedOn) : null,
      exitedOn: b.exitedOn ? new Date(b.exitedOn) : null,
      exitReason: b.exitReason ?? '',
      wageBasis: b.wageBasis,
      wageAmount: b.wageAmount,
      dutyStart: b.dutyStart,
      dutyEnd: b.dutyEnd,
      weeklyOff: Array.isArray(b.weeklyOff) ? b.weeklyOff : [],
    };

    const doc = await StaffEmployment.findOneAndUpdate(
      { staffId },
      { $set: update },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();

    return res.json({ staffId, employment: visibleEmployment(doc, req.user?.role) });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
    return next(err);
  }
}
