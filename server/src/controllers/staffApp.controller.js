import Staff from '../models/Staff.js';
import { getRestaurantPlan } from '../services/authCache.js';
import { hasPlanFeature } from '../config/plans.js';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import { timingFor } from '../services/attendanceTiming.service.js';
import { businessDateIST } from '../services/drawerClose.service.js';
import { recordMark, num, CONSENT_VERSION } from '../services/attendanceMarkCore.service.js';

const DEFAULT_GRACE_MINUTES = 10;

/**
 * GET /:restaurantId/staff-app/me — who is signed in and which sections to show.
 * Runs behind `staffAppGate()`, which leaves the restaurant on
 * `req.staffAppRestaurant`.
 */
export async function me(req, res, next) {
  try {
    const r = req.staffAppRestaurant;
    const staff = await Staff.findOne({ _id: req.user.id, restaurantId: req.params.restaurantId })
      .select('name role isActive')
      .lean();
    if (!staff || staff.isActive === false) return res.status(401).json({ error: 'Unauthorized' });

    // `hr` mirrors requireHrFlag + requirePlanFeature('hr'): both must be on.
    const plan = r.flags?.hrms ? await getRestaurantPlan(req.params.restaurantId) : null;
    const hr = !!(r.flags?.hrms && plan && hasPlanFeature(plan, 'hr'));

    res.json({
      id: String(staff._id),
      name: staff.name || null,
      role: staff.role,
      isManager: staff.role === 'manager' || staff.role === 'supervisor',
      sections: { hr, ops: r.flags?.ops === true },
      grace: r.settings?.hrSelfMarking?.graceMinutes ?? DEFAULT_GRACE_MINUTES,
    });
  } catch (err) { next(err); }
}

const STALE_NOTICE = 'Your app is showing an out-of-date notice — close and reopen it';

/**
 * How the day stands for `staffId` after an accepted mark: read back the
 * register (the entry may hold an earlier in-mark this one did not overwrite).
 */
async function timingAfterMark({ restaurantId, staffId, graceMinutes }) {
  const day = await DailyAttendance.findOne({
    restaurantId, date: new Date(`${businessDateIST(new Date())}T00:00:00.000Z`),
  }).select('entries').lean();
  const entry = day?.entries?.find((e) => String(e.staffId) === String(staffId));
  const employment = await StaffEmployment.findOne({ restaurantId, staffId }).select('dutyStart dutyEnd').lean();
  return timingFor({
    inTime: entry?.inTime, outTime: entry?.outTime,
    dutyStart: employment?.dutyStart, dutyEnd: employment?.dutyEnd,
    graceMinutes: graceMinutes ?? DEFAULT_GRACE_MINUTES,
  });
}

/**
 * POST /:restaurantId/staff-app/mark — the signed-in person marks THEMSELVES.
 *
 * The person is `req.user.id`, never the body: a `staffId` in the request is
 * ignored, which is what stops one phone marking a colleague in. `deviceId`
 * is the session's token hash prefix (`authenticate` attaches `req.tokenHash`
 * but not the Session _id) — stable per login, unforgeable by the caller.
 */
export async function mark(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId).select('settings.hrSelfMarking').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.settings?.hrSelfMarking?.enabled !== true) {
      return res.status(403).json({ error: 'Self-marking is not switched on for this restaurant' });
    }
    const staffId = new mongoose.Types.ObjectId(String(req.user.id));
    const { status, body } = await recordMark({
      restaurantId, staffId,
      kind: String(req.body?.kind || ''), file: req.file,
      lat: num(req.body?.lat), lng: num(req.body?.lng), accuracy: num(req.body?.accuracy),
      isMock: req.body?.isMock === true || req.body?.isMock === 'true',
      source: 'app', deviceId: `app:${String(req.tokenHash || '').slice(0, 16)}`,
      requireLocation: true, refuseOnLeave: true,
      consentVersion: req.body?.consentVersion, staleNoticeError: STALE_NOTICE,
    });
    if (body?.accepted) {
      body.timing = await timingAfterMark({
        restaurantId, staffId, graceMinutes: restaurant.settings?.hrSelfMarking?.graceMinutes,
      });
    }
    return res.status(status).json(body);
  } catch (err) { return next(err); }
}

/**
 * POST /:restaurantId/staff-app/team/:staffId/mark — a manager/supervisor
 * marks a team member whose phone is dead or lost. Behind `requireTeamRole`.
 *
 * The photo is of the PERSON and the location is the MANAGER's own phone (the
 * fence still applies: the manager has to be at the outlet). Consent is the
 * subject's. The reason is mandatory and ends up on the mark and the register.
 */
export async function markForTeamMember(req, res, next) {
  try {
    const { restaurantId, staffId: rawId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId).select('settings.hrSelfMarking').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.settings?.hrSelfMarking?.enabled !== true) {
      return res.status(403).json({ error: 'Self-marking is not switched on for this restaurant' });
    }
    const reason = String(req.body?.reason ?? '').trim();
    if (reason.length < 3 || reason.length > 200) {
      return res.status(400).json({ error: 'Give a reason (at least 3 characters)' });
    }
    if (!mongoose.Types.ObjectId.isValid(rawId) || String(new mongoose.Types.ObjectId(rawId)) !== String(rawId)) {
      return res.status(400).json({ error: 'Unknown staff member' });
    }
    if (String(rawId) === String(req.user.id)) {
      return res.status(400).json({ error: 'Mark yourself from Home' });
    }
    const staffId = new mongoose.Types.ObjectId(rawId);
    // The core's own lookup is outlet-scoped too, but the subject's name is
    // needed for the consent/leave copy before the core runs.
    const [subject, manager] = await Promise.all([
      Staff.findOne({ _id: staffId, restaurantId, isActive: true }).select('name').lean(),
      Staff.findById(req.user.id).select('name').lean(),
    ]);
    if (!subject) return res.status(400).json({ error: 'Unknown staff member' });
    const name = subject.name || 'This person';
    const { status, body } = await recordMark({
      restaurantId, staffId,
      kind: String(req.body?.kind || ''), file: req.file,
      lat: num(req.body?.lat), lng: num(req.body?.lng), accuracy: num(req.body?.accuracy),
      isMock: req.body?.isMock === true || req.body?.isMock === 'true',
      source: 'manager', markedBy: req.user.id, reason, markerName: manager?.name || '',
      deviceId: `app:${String(req.tokenHash || '').slice(0, 16)}`,
      requireLocation: true, refuseOnLeave: true,
      // The manager's app sends the current notice; the subject's acceptance is what the core checks.
      consentVersion: CONSENT_VERSION, staleNoticeError: STALE_NOTICE,
      consentError: `${name} has not accepted the attendance photo notice yet`,
      leaveError: `${name} is on leave today`,
    });
    if (body?.accepted) {
      body.timing = await timingAfterMark({
        restaurantId, staffId, graceMinutes: restaurant.settings?.hrSelfMarking?.graceMinutes,
      });
    }
    return res.status(status).json(body);
  } catch (err) { return next(err); }
}

/** GET /:restaurantId/staff-app/consent — what the app must compare before opening the camera. */
export async function getConsent(req, res, next) {
  try {
    const employment = await StaffEmployment.findOne({ restaurantId: req.params.restaurantId, staffId: req.user.id })
      .select('selfConsent.acceptedVersion').lean();
    res.json({ consentVersion: CONSENT_VERSION, acceptedVersion: employment?.selfConsent?.acceptedVersion ?? null });
  } catch (err) { next(err); }
}

/**
 * POST /:restaurantId/staff-app/consent — record the caller's own acceptance.
 * Same rules as the kiosk's `acceptConsent` (selfMark.controller.js), minus the
 * body `staffId`: only `req.user.id` can ever be recorded.
 */
export async function acceptConsent(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId).select('settings.hrSelfMarking').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.settings?.hrSelfMarking?.enabled !== true) {
      return res.status(403).json({ error: 'Self-marking is not switched on for this restaurant' });
    }
    // Recording a stale notice as acceptance of the current one would be fabricated consent.
    if (String(req.body?.version || '') !== CONSENT_VERSION) {
      return res.status(400).json({ error: STALE_NOTICE });
    }
    const employment = await StaffEmployment.findOne({ restaurantId, staffId: req.user.id }).select('_id').lean();
    if (!employment) return res.status(400).json({ error: 'This person is not set up in HR yet' });
    // Filtered on the version so a bump overwrites a stale acceptance, while re-accepting the same version does not restamp the date.
    await StaffEmployment.updateOne(
      { _id: employment._id, 'selfConsent.acceptedVersion': { $ne: CONSENT_VERSION } },
      { $set: { 'selfConsent.acceptedAt': new Date(), 'selfConsent.acceptedVersion': CONSENT_VERSION } },
    );
    res.json({ ok: true, consentVersion: CONSENT_VERSION });
  } catch (err) { next(err); }
}
