import express from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { requireOwner, requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { requireHrKiosk, requireKioskOwnsRestaurant } from '../middleware/hrKioskAuth.middleware.js';
import { requireOutletMatch } from './ops.routes.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import Restaurant from '../models/Restaurant.js';
import * as attendance from '../controllers/attendance.controller.js';
import * as people from '../controllers/staffEmployment.controller.js';
import * as adjustments from '../controllers/staffAdjustment.controller.js';
import * as requests from '../controllers/hrRequests.controller.js';
import * as payroll from '../controllers/payroll.controller.js';
import * as kiosks from '../controllers/hrKiosk.controller.js';
import * as selfMark from '../controllers/selfMark.controller.js';
import * as attendanceMarks from '../controllers/attendanceMarks.controller.js';

const router = express.Router();
const requireHr = requirePlanFeature('hr');

/**
 * Per-outlet switch, on top of the `hr` plan feature — both must be on. HRMS
 * ships dark and reaches one store at a time (Sip & Kush first); see
 * `src/scripts/set-store-flag.js`.
 *
 * 404, not 403, and the ordering in `buildGate` below matters as much as the
 * status: a caller pointed at ANOTHER outlet must be refused by
 * `requireOutletMatch` before this ever runs, or the 404-vs-403 split becomes
 * an oracle — a cross-tenant caller could learn whether another store has HRMS
 * purely from the status code. Same reasoning, same shape, as
 * `requireOpsFlag`.
 */
export async function requireHrFlag(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.hrms').lean();
    if (!r?.flags?.hrms) return res.status(404).json({ error: 'Not found' });
    next();
  } catch (err) { next(err); }
}

/**
 * Every path here begins `/:restaurantId/hr/` so `moduleForPath` resolves them
 * to the `hr` module — see the single-segment note in config/modules.js.
 *
 * `requireOutletMatch` is composed here rather than left to each controller's
 * own `assertRestaurantMatch`. Ops learned this the hard way (findings A/C/D
 * of its task-4 review): a controller that forgets the check is an IDOR again,
 * whereas a route built from this helper cannot forget it. The controllers
 * keep their own check as well — two layers, same as the owner gates.
 */
const gate = (...role) => [...role, requireOutletMatch, requireHrFlag, requireActivePlan, requireHr];

router.get('/:restaurantId/hr/attendance', ...gate(...requireOwnerOrManager), attendance.monthGrid);
router.get('/:restaurantId/hr/attendance/:date', ...gate(...requireOwnerOrManager), attendance.getDay);
router.patch('/:restaurantId/hr/attendance/:date', ...gate(...requireOwnerOrManager), attendance.patchDay);
router.post('/:restaurantId/hr/attendance/:date/reopen', ...gate(...requireOwner), attendance.reopenDay);

router.get('/:restaurantId/hr/people', ...gate(...requireOwnerOrManager), people.listPeople);
// Owner-or-manager: a manager sets someone up and edits their duty pattern.
// Pay is guarded INSIDE the controller instead — only the owner may change a
// wage — because the distinction is per-field, which a route gate cannot make.
router.put('/:restaurantId/hr/people/:staffId', ...gate(...requireOwnerOrManager), people.upsertEmployment);

// Staff-app leave/advance requests, decided from the dashboard. The same service
// functions as the app's team routes; this is how an owner (who never opens the
// staff app) decides when an outlet has no manager. Self-decide stays refused.
router.get('/:restaurantId/hr/leave-requests', ...gate(...requireOwnerOrManager), requests.listLeave);
router.post('/:restaurantId/hr/leave-requests/:id/approve', ...gate(...requireOwnerOrManager), validateObjectId('id'), requests.approveLeave);
router.post('/:restaurantId/hr/leave-requests/:id/reject', ...gate(...requireOwnerOrManager), validateObjectId('id'), requests.rejectLeave);
router.get('/:restaurantId/hr/advance-requests', ...gate(...requireOwnerOrManager), requests.listAdvance);
router.post('/:restaurantId/hr/advance-requests/:id/approve', ...gate(...requireOwnerOrManager), validateObjectId('id'), requests.approveAdvance);
router.post('/:restaurantId/hr/advance-requests/:id/reject', ...gate(...requireOwnerOrManager), validateObjectId('id'), requests.rejectAdvance);

// Pay adjustments (C1). `moduleForPath` resolves `/hr/adjustments` to the `hr`
// module because it keys off the FIRST path segment after the restaurant id —
// no config change needed, and routeCoverage passes unaltered.
router.get('/:restaurantId/hr/adjustments', ...gate(...requireOwnerOrManager), adjustments.listAdjustments);
router.post('/:restaurantId/hr/adjustments', ...gate(...requireOwnerOrManager), adjustments.recordAdjustment);

// Owner-only. Approving turns a request into a debt; voiding erases one. Both
// are stricter than `Expense`, which permits a manager to void — deliberately,
// because the manager voiding an advance often shares a shift with the person
// who owes it.
router.post('/:restaurantId/hr/adjustments/:id/approve', ...gate(...requireOwner), validateObjectId('id'), adjustments.approveAdjustment);
router.post('/:restaurantId/hr/adjustments/:id/reject', ...gate(...requireOwner), validateObjectId('id'), adjustments.rejectAdjustment);
router.post('/:restaurantId/hr/adjustments/:id/void', ...gate(...requireOwner), validateObjectId('id'), adjustments.voidAdjustment);
router.post('/:restaurantId/hr/adjustments/:id/mark-paid', ...gate(...requireOwner), validateObjectId('id'), adjustments.markIncentivePaid);
router.post('/:restaurantId/hr/adjustments/:id/mark-settled', ...gate(...requireOwner), validateObjectId('id'), adjustments.markPenaltySettled);

/**
 * Payroll (C3). OWNER-ONLY, every route, INCLUDING THE READS.
 *
 * Not the usual `requireOwnerOrManager`: every payroll line carries a wage,
 * and the `hr` permission module declares exactly one segment, so `hr:view`
 * grants every GET in the module — there is no tick a restaurant could clear
 * that hides the wage column from a manager. A route gate is the only place
 * that distinction can be made. Same reasoning that put compensation in
 * `StaffEmployment` instead of `Staff`.
 *
 * `moduleForPath` still resolves these to the `hr` module: it keys off the
 * first path segment after the restaurant id, which is literally `hr`. No
 * config change, and routeCoverage passes unaltered.
 */
router.get('/:restaurantId/hr/payroll/rules', ...gate(...requireOwner), payroll.getRules);
router.put('/:restaurantId/hr/payroll/rules', ...gate(...requireOwner), payroll.putRules);

router.get('/:restaurantId/hr/payroll', ...gate(...requireOwner), payroll.listRuns);
router.post('/:restaurantId/hr/payroll/:year/:month/compute', ...gate(...requireOwner), payroll.computeRun);
router.get('/:restaurantId/hr/payroll/:runId', ...gate(...requireOwner), validateObjectId('runId'), payroll.getRun);
router.delete('/:restaurantId/hr/payroll/:runId', ...gate(...requireOwner), validateObjectId('runId'), payroll.deleteRun);
router.post('/:restaurantId/hr/payroll/:runId/approve', ...gate(...requireOwner), validateObjectId('runId'), payroll.approveRun);
router.post('/:restaurantId/hr/payroll/:runId/pay', ...gate(...requireOwner), validateObjectId('runId'), payroll.payRun);
router.get('/:restaurantId/hr/payroll/:runId/payslip/:staffId', ...gate(...requireOwner), validateObjectId('runId'), payroll.payslip);
router.get('/:restaurantId/hr/payroll/:runId/payout-sheet', ...gate(...requireOwner), validateObjectId('runId'), payroll.payoutSheet);

// HR self-marking kiosks (project B). Under /:restaurantId/hr/ like everything
// else in this module — NOT /restaurants/me/, which print-agent pairing uses:
// a /me/ path carries no :restaurantId, so moduleForPath would resolve nothing
// and the hr permission tick would enforce nothing. See config/modules.js.
// Owner-only, both ends: a kiosk token is what lets marks be written at all,
// so minting one is at least as sensitive as removing one — a manager could
// pair a personal phone and produce marks carrying selfie and geofence
// evidence (evidence STRONGER than that manager's own DailyAttendance edits),
// and could not un-pair it afterwards, so the rogue device would outlive
// their intent. Same reasoning C1 used for advance approval and voiding.
// Reading the paired list is not minting, so GET stays owner-or-manager.
router.post('/:restaurantId/hr/kiosks/pair/start', ...gate(...requireOwner), kiosks.startKioskPairing);
router.get('/:restaurantId/hr/kiosks', ...gate(...requireOwnerOrManager), kiosks.listKiosks);
// Two shapes, one handler. The query form is the one the dashboard uses
// (client/src/api/hr.js), because a path segment cannot carry every id this
// route has to be able to revoke: `.` and `..` are dot segments, and a browser
// — or any conforming URL parser — removes them before the request leaves, so
// `DELETE .../hr/kiosks/..` arrives as `DELETE .../hr/`. Percent-encoding does
// NOT rescue it; the WHATWG URL Standard treats `%2e%2e` as a double-dot
// segment too. `claimKioskPairing` refuses to pair such an id now, so nothing
// new can reach this state, but revocation is the only control the spec has
// over a stolen tablet and it should not depend on what the tablet named
// itself. The path form stays because it is the readable one for an ordinary
// id and is what a human reaches for.
router.delete('/:restaurantId/hr/kiosks', ...gate(...requireOwner), kiosks.revokeKiosk);
router.delete('/:restaurantId/hr/kiosks/:deviceId', ...gate(...requireOwner), kiosks.revokeKiosk);

// The owner's review screen for what the kiosk recorded (project B, Task 9).
// Owner-or-manager, same as reading the paired kiosks list above — this is a
// read, not a mint. Human route, so it takes the same `gate(...)` chain
// (requireOutletMatch -> requireHrFlag -> requireActivePlan -> requireHr)
// every other owner-facing HR route uses; it is NOT on kioskGate.
router.get('/:restaurantId/hr/marks', ...gate(...requireOwnerOrManager), attendanceMarks.listMarks);

// 2MB is generous for a 640x480 JPEG at quality 0.7 (~40KB). Memory storage,
// like expenses.routes.js — the buffer goes straight to object storage and
// never touches this disk.
const selfieUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

/**
 * TWO limiters, and which side of auth each sits on is the whole point.
 *
 * There used to be one, mounted before the gate and keyed on the raw
 * `Authorization` header — so an UNAUTHENTICATED caller varying that header
 * got a fresh bucket every request and the limiter bounded nothing at all
 * before auth, which is exactly where a limiter earns its keep. A paired
 * kiosk sends a constant token, so the only caller it ever constrained was
 * the legitimate one.
 *
 * Per-IP runs FIRST, ahead of auth, and keys on the address (the library's
 * own default key generator, which handles IPv6 correctly). Generous, because
 * a shop's tablets all sit behind one NAT address.
 *
 * Per-device runs AFTER `requireHrKiosk`, keyed on the resolved
 * `req.kiosk.deviceId` — a value a caller cannot forge or vary, because it
 * comes from the token lookup. That is the budget a wedged tablet retrying in
 * a loop spends, and the reason it must not be able to spend the till's:
 * `hubReplayRateLimit` records the same lesson.
 *
 * Both are wrapped in NAMED functions so the route chain is inspectable —
 * express-rate-limit's own middleware is anonymous, which would make two
 * limiters indistinguishable to `routeHandlerNames` and their ORDER
 * unassertable (see hrFlagGate.test.js).
 */
const kioskIpLimiter = rateLimit({
  windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false,
  message: { error: 'too_many_requests' },
});
export function kioskIpRateLimit(req, res, next) { return kioskIpLimiter(req, res, next); }

const kioskDeviceLimiter = rateLimit({
  windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => String(req.kiosk?.deviceId || ''),
  message: { error: 'too_many_requests' },
});
export function kioskDeviceRateLimit(req, res, next) { return kioskDeviceLimiter(req, res, next); }

/**
 * The kiosk's own gate. It cannot use `gate(...)` above: its caller is a
 * device with no JWT, so there is no role guard to run.
 *
 * ORDER IS LOAD-BEARING. requireKioskOwnsRestaurant runs BEFORE requireHrFlag,
 * exactly as requireOutletMatch does for the human routes above: reversing
 * them turns the 404-vs-403 split into an oracle, letting a cross-tenant
 * caller learn whether another outlet has HRMS purely from the status code.
 */
const kioskGate = [requireHrKiosk, requireKioskOwnsRestaurant, requireHrFlag, requireActivePlan, requireHr];

router.post(
  '/:restaurantId/hr/self-mark',
  kioskIpRateLimit,
  ...kioskGate,
  kioskDeviceRateLimit,
  selfieUpload.single('selfie'),
  selfMark.selfMark,
);

// The roster the kiosk screen opens with, before any tap. Same gate as the
// mark itself — a device with no JWT, so requireHrKiosk +
// requireKioskOwnsRestaurant stand in for requireOutletMatch.
router.get('/:restaurantId/hr/self-mark/roster', ...kioskGate, selfMark.kioskRoster);

// "I agree" on the consent notice, which the tablet shows BEFORE the camera
// opens (spec §8). Its own endpoint rather than a field on the mark: see the
// docblock on acceptConsent for why a consent gate that the mark request also
// satisfies could never refuse anything.
router.post(
  '/:restaurantId/hr/self-mark/consent',
  kioskIpRateLimit,
  ...kioskGate,
  kioskDeviceRateLimit,
  selfMark.acceptConsent,
);

export default router;

/**
 * The tablet's claim endpoint. Its own router because the caller has no
 * session and no outlet id yet, so it cannot live under /:restaurantId/.
 * Mounted at /api/v1/hr-kiosk in app.js, beside publicKdsRouter.
 */
export const publicHrKioskRouter = express.Router();

const kioskClaimRateLimit = rateLimit({
  windowMs: 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false,
  message: { error: 'too_many_requests' },
});

publicHrKioskRouter.post('/pair/claim', kioskClaimRateLimit, kiosks.claimKioskPairing);
