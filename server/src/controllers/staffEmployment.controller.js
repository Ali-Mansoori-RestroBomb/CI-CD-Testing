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
/** Bank details ride the same per-field owner gate as pay ON WRITE — the
 *  route is owner-or-manager because a manager legitimately edits duty
 *  timings, and an account number is not one. Unlike pay, that gate is now
 *  READ *and* write: `visibleEmployment` masks these for anyone who is not
 *  the owner. Nobody ever made the wage-visibility call (relaxed to managers
 *  on purpose) for payment credentials. */
const BANK_FIELDS = ['bankAccountNumber', 'bankIfsc'];
const OWNER_ONLY_FIELDS = [...WAGE_FIELDS, ...BANK_FIELDS];

function maskAccountNumber(v) {
  if (!v) return v ?? '';
  const digits = String(v);
  return `••••${digits.slice(-4)}`;
}

/**
 * Everyone who can reach this module may SEE pay; only the owner may change
 * it. Visibility was narrowed to the owner originally; that was relaxed
 * deliberately — a manager running attendance and payroll prep needs to see
 * the figures they are working against. The protection that matters, and
 * stays, is that nobody but the owner can CHANGE what someone is paid.
 *
 * Bank credentials did NOT get that relaxation. For a non-owner caller, mask
 * `bankAccountNumber` to its last 4 digits and blank `bankIfsc` outright.
 */
function visibleEmployment(emp, isOwner) {
  if (!emp) return null;
  const out = { ...emp };
  delete out._id;
  delete out.__v;
  if (!isOwner) {
    out.bankAccountNumber = maskAccountNumber(out.bankAccountNumber);
    out.bankIfsc = '';
  }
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
    const isOwner = req.user?.role === 'owner'; // fails CLOSED on a missing/unexpected role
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
          employment: visibleEmployment(byStaffId.get(String(s._id)), isOwner),
        }))
    );
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

export async function upsertEmployment(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { staffId } = req.params;
    const isOwner = req.user?.role === 'owner'; // fails CLOSED on a missing/unexpected role

    // Scoped lookup — a staffId from another restaurant must not resolve.
    const person = await Staff.findOne({ _id: staffId, restaurantId }).select('_id').lean();
    if (!person) return res.status(404).json({ error: 'No such team member' });

    const b = req.body || {};
    // Normalised ONCE, here, before the guard below ever compares it: the
    // schema stores bankIfsc upper case, so comparing a manager's raw
    // (possibly lower-case) resend against the stored value would trip the
    // owner-only guard on a no-op change. Normalising only inside the
    // validation further down — which is where this used to live — never
    // reaches that comparison, so the guard and the validation could see two
    // different ideas of "the same value". One normalisation point means the
    // guard, the validation, and the write all agree.
    if (b.bankIfsc != null) b.bankIfsc = String(b.bankIfsc).trim().toUpperCase();
    const existing = await StaffEmployment.findOne({ staffId }).lean();

    /**
     * A manager may set someone up and edit their duty pattern; only the owner
     * may decide pay.
     *
     * The rule is about a real CHANGE, not about the payload mentioning
     * wages: the edit drawer echoes the stored wage back on every save, so a
     * manager saving a duty timing legitimately sends the existing figures
     * untouched. Refusing on mere presence would make the drawer unusable for
     * them. It refuses — rather than silently dropping the field — because a
     * silent drop is exactly what let an earlier version return 200 while a
     * forged wage landed in the database.
     *
     * COUPLING: `visibleEmployment` now MASKS `bankAccountNumber` (last 4
     * digits) and blanks `bankIfsc` for a non-owner. If a non-owner client
     * ever echoes that masked/blank value back on save, it reads here as a
     * "change" (it does not equal `existing[k]`) and this guard correctly
     * refuses it 403 — including on an otherwise-legitimate duty-timing
     * save. The client must omit bank fields entirely for a non-owner caller
     * rather than resend what it was shown. Do not "fix" this guard to
     * tolerate the masked/blank shape — that would let a manager overwrite a
     * real account number with a masked stand-in.
     */
    if (!isOwner) {
      const changesOwnerOnly = OWNER_ONLY_FIELDS.some(
        (k) => Object.hasOwn(b, k) && b[k] != null && b[k] !== existing?.[k]
      );
      if (changesOwnerOnly) {
        return res.status(403).json({ error: 'Only the owner can change wages or bank details' });
      }
    }

    // Wage is optional — a manager sets someone up without one, and the owner
    // fills it in later. Validate only what was actually supplied.
    if (b.wageBasis != null && !WAGE_BASES.includes(b.wageBasis)) {
      return res.status(400).json({ error: `wageBasis must be one of ${WAGE_BASES.join(', ')}` });
    }
    if (b.wageAmount != null && (!Number.isFinite(b.wageAmount) || b.wageAmount < 0)) {
      return res.status(400).json({ error: 'wageAmount must be a number 0 or more' });
    }
    // Refused rather than stored malformed: a wrong IFSC is a payment that
    // bounces days later, by which time the payslip says it was paid.
    // `b.bankIfsc` is already normalised (trimmed, upper case) above.
    const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
    if (b.bankIfsc != null && b.bankIfsc !== '' && !IFSC.test(b.bankIfsc)) {
      return res.status(400).json({ error: 'bankIfsc must look like HDFC0001234' });
    }
    if (b.bankAccountNumber != null && String(b.bankAccountNumber).trim() !== ''
        && !/^\d{9,18}$/.test(String(b.bankAccountNumber).trim())) {
      return res.status(400).json({ error: 'bankAccountNumber must be 9 to 18 digits' });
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
      dutyStart: b.dutyStart,
      dutyEnd: b.dutyEnd,
      weeklyOff: Array.isArray(b.weeklyOff) ? b.weeklyOff : [],
    };

    // Pay is only touched when the caller actually supplied it. Writing
    // `undefined` unconditionally would erase an existing wage the moment
    // anyone saved the form without it — silent data loss on a field only the
    // owner can restore.
    for (const key of OWNER_ONLY_FIELDS) {
      if (Object.hasOwn(b, key)) update[key] = b[key];
    }

    const doc = await StaffEmployment.findOneAndUpdate(
      { staffId },
      { $set: update },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();

    return res.json({ staffId, employment: visibleEmployment(doc, isOwner) });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
    return next(err);
  }
}
