import Staff from '../models/Staff.js';
import { REQUEST_STATUSES } from '../models/LeaveRequest.js';
import { getRestaurantPlan } from '../services/authCache.js';
import { hasPlanFeature } from '../config/plans.js';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import { timingFor } from '../services/attendanceTiming.service.js';
import { businessDateIST } from '../services/drawerClose.service.js';
import { recordMark, num, CONSENT_VERSION, APP_CONSENT_VERSION } from '../services/attendanceMarkCore.service.js';
import * as reads from '../services/staffAppReads.service.js';
import * as leave from '../services/leaveRequest.service.js';
import * as advance from '../services/advanceRequest.service.js';
import { generatePayslipPdf } from '../services/payslip.service.js';
import StaffDeviceToken from '../models/StaffDeviceToken.js';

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
      // opsIncentives: the decisions inbox needs both flags (the cases routes sit behind the incentives gate).
      sections: { hr, ops: r.flags?.ops === true, opsIncentives: r.flags?.opsIncentives === true && r.flags?.ops === true },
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
      .select('appConsent.acceptedVersion').lean();
    res.json({ consentVersion: APP_CONSENT_VERSION, acceptedVersion: employment?.appConsent?.acceptedVersion ?? null });
  } catch (err) { next(err); }
}

/**
 * POST /:restaurantId/staff-app/consent — record the caller's own acceptance.
 * Same rules as the kiosk's `acceptConsent` (selfMark.controller.js), but for the APP notice (`appConsent`, never the kiosk's `selfConsent`), minus the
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
    if (String(req.body?.version || '') !== APP_CONSENT_VERSION) {
      return res.status(400).json({ error: STALE_NOTICE });
    }
    const employment = await StaffEmployment.findOne({ restaurantId, staffId: req.user.id }).select('_id').lean();
    if (!employment) return res.status(400).json({ error: 'This person is not set up in HR yet' });
    // Filtered on the version so a bump overwrites a stale acceptance, while re-accepting the same version does not restamp the date.
    await StaffEmployment.updateOne(
      { _id: employment._id, 'appConsent.acceptedVersion': { $ne: APP_CONSENT_VERSION } },
      { $set: { 'appConsent.acceptedAt': new Date(), 'appConsent.acceptedVersion': APP_CONSENT_VERSION } },
    );
    res.json({ ok: true, consentVersion: APP_CONSENT_VERSION });
  } catch (err) { next(err); }
}

// ---- Read side: every /me route derives the subject from req.user.id; a staffId in the query is never read. ----

const readCtx = (req) => ({
  restaurantId: req.params.restaurantId, staffId: req.user.id,
  restaurant: req.staffAppRestaurant, ymd: businessDateIST(new Date()),
});

export async function myToday(req, res, next) {
  try { res.json(await reads.myToday(readCtx(req))); } catch (err) { next(err); }
}

export async function myAttendance(req, res, next) {
  try {
    const ctx = readCtx(req);
    const month = req.query.month == null ? ctx.ymd.slice(0, 7) : String(req.query.month);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: 'month must be YYYY-MM' });
    res.json(await reads.myAttendance({ ...ctx, month, todayYmd: ctx.ymd }));
  } catch (err) { next(err); }
}

export async function myMoney(req, res, next) {
  try { res.json(await reads.myMoney(readCtx(req))); } catch (err) { next(err); }
}

export async function myPayslips(req, res, next) {
  try { res.json(await reads.myPayslips(readCtx(req))); } catch (err) { next(err); }
}

export async function myPayslip(req, res, next) {
  try {
    const ctx = readCtx(req);
    const found = await reads.myPayslipLine({ ...ctx, runId: req.params.runId });
    if (!found) return res.status(404).json({ error: 'No payslip' });
    const restaurant = await Restaurant.findById(ctx.restaurantId).select('name address gstin').lean();
    const buffer = await generatePayslipPdf({ restaurant, period: found.run.period, line: found.line });
    const stamp = `${found.run.period.year}-${String(found.run.period.month).padStart(2, '0')}`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="payslip-${stamp}.pdf"`);
    res.send(buffer);
  } catch (err) { next(err); }
}

export async function myOpsScore(req, res, next) {
  try {
    const raw = Number.parseInt(String(req.query.days ?? '30'), 10);
    const days = Number.isFinite(raw) ? Math.min(Math.max(raw, 1), 365) : 30;
    const ctx = readCtx(req);
    res.json(await reads.myOpsScore({ ...ctx, days, todayYmd: ctx.ymd }));
  } catch (err) { next(err); }
}

export async function myOpsToday(req, res, next) {
  try { res.json(await reads.myOpsToday({ restaurantId: req.params.restaurantId, user: req.user })); } catch (err) { next(err); }
}

export async function teamToday(req, res, next) {
  try { res.json(await reads.teamToday(readCtx(req))); } catch (err) { next(err); }
}

// ---- Leave requests: the applicant is always req.user.id; a staffId in the body is never read. ----

/** Service errors carry { status, body }; anything else is a real bug. */
const leaveErr = (res, next) => (err) => (err.status && err.body ? res.status(err.status).json(err.body) : next(err));

export async function applyLeave(req, res, next) {
  try {
    const { fromYmd, toYmd, leaveType, reason } = req.body || {};
    const row = await leave.createLeaveRequest({
      restaurantId: req.params.restaurantId, staffId: req.user.id, fromYmd, toYmd, leaveType, reason,
    });
    res.status(201).json(row);
  } catch (err) { leaveErr(res, next)(err); }
}

export async function myLeave(req, res, next) {
  try { res.json(await leave.listMine(req.params.restaurantId, req.user.id)); } catch (err) { next(err); }
}

export async function cancelLeave(req, res, next) {
  try {
    res.json(await leave.cancelMine({ restaurantId: req.params.restaurantId, staffId: req.user.id, requestId: req.params.id }));
  } catch (err) { leaveErr(res, next)(err); }
}

export async function teamLeave(req, res, next) {
  try {
    const status = String(req.query.status || 'pending');
    if (status !== 'all' && !REQUEST_STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status' });
    res.json(await leave.listForTeam(req.params.restaurantId, status));
  } catch (err) { next(err); }
}

const actorOf = async (req) => ({
  id: req.user.id,
  name: (await Staff.findById(req.user.id).select('name').lean())?.name || '',
});

export async function approveLeaveRequest(req, res, next) {
  try {
    res.json(await leave.approveLeave(req.params.id, await actorOf(req), {
      restaurantId: req.params.restaurantId, leavePaid: req.body?.leavePaid,
    }));
  } catch (err) { leaveErr(res, next)(err); }
}

export async function rejectLeaveRequest(req, res, next) {
  try {
    res.json(await leave.rejectLeave(req.params.id, await actorOf(req), {
      restaurantId: req.params.restaurantId, note: req.body?.note,
    }));
  } catch (err) { leaveErr(res, next)(err); }
}

// ---- Advance requests: same shape as leave. The asker is always req.user.id. ----

export async function askAdvance(req, res, next) {
  try {
    const { amount, reason } = req.body || {};
    res.status(201).json(await advance.createAdvanceRequest({
      restaurantId: req.params.restaurantId, staffId: req.user.id, amount, reason,
    }));
  } catch (err) { leaveErr(res, next)(err); }
}

export async function myAdvance(req, res, next) {
  try { res.json(await advance.listMine(req.params.restaurantId, req.user.id)); } catch (err) { next(err); }
}

export async function cancelAdvance(req, res, next) {
  try {
    res.json(await advance.cancelMine({ restaurantId: req.params.restaurantId, staffId: req.user.id, requestId: req.params.id }));
  } catch (err) { leaveErr(res, next)(err); }
}

export async function teamAdvance(req, res, next) {
  try {
    const status = String(req.query.status || 'pending');
    if (status !== 'all' && !REQUEST_STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status' });
    res.json(await advance.listForTeam(req.params.restaurantId, status));
  } catch (err) { next(err); }
}

export async function approveAdvanceRequest(req, res, next) {
  try {
    res.json(await advance.approveAdvance(req.params.id, await actorOf(req), {
      restaurantId: req.params.restaurantId, paymentMode: req.body?.paymentMode,
    }));
  } catch (err) { leaveErr(res, next)(err); }
}

export async function rejectAdvanceRequest(req, res, next) {
  try {
    res.json(await advance.rejectAdvance(req.params.id, await actorOf(req), {
      restaurantId: req.params.restaurantId, note: req.body?.note,
    }));
  } catch (err) { leaveErr(res, next)(err); }
}

/**
 * POST /:restaurantId/staff-app/me/devices { token } — register this phone for
 * push. Tied to the calling login session (`req.tokenHash`) so logout drops it;
 * a token already held by someone else moves to the caller (unique token).
 */
export async function registerDevice(req, res, next) {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token || token.length > 4096) return res.status(400).json({ error: 'token is required' });
    if (!req.tokenHash) return res.status(401).json({ error: 'Unauthorized' });
    const doc = {
      restaurantId: req.params.restaurantId, staffId: req.user.id,
      sessionId: String(req.tokenHash), platform: 'android', lastSeenAt: new Date(),
    };
    const upsert = () => StaffDeviceToken.updateOne({ token }, { $set: doc }, { upsert: true });
    try { await upsert(); } catch (err) {
      if (err?.code !== 11000) throw err; // lost an upsert race on the unique token: it exists now
      await upsert();
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
}

/** DELETE /:restaurantId/staff-app/me/devices/:token — only the caller's own. */
export async function unregisterDevice(req, res, next) {
  try {
    await StaffDeviceToken.deleteOne({
      token: req.params.token, restaurantId: req.params.restaurantId, staffId: req.user.id,
    });
    res.json({ ok: true });
  } catch (err) { next(err); }
}
