import express from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { staffAppGate, requireTeamRole, requireManagerRole } from '../middleware/staffApp.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { requireHrFlag } from './hr.routes.js';
import { requireOpsFlag } from './ops.routes.js';
import * as staffApp from '../controllers/staffApp.controller.js';

const router = express.Router();

/** Same two gates the HR routes carry (`gate()` in hr.routes.js), after the staff-app flag. */
const hrGate = (...extra) => staffAppGate(requireHrFlag, requireActivePlan, requirePlanFeature('hr'), ...extra);

// Same limits as the kiosk's selfieUpload (hr.routes.js): memory storage, 2MB, one file.
const selfieUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

// Same shape as the kiosk's per-device limiter (20/min), keyed by the caller's
// session (`req.tokenHash`, set by `authenticate`) — a value a caller cannot
// forge or vary. Named wrapper so the chain stays inspectable.
const appMarkLimiter = rateLimit({
  windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => String(req.tokenHash || ''),
  message: { error: 'too_many_requests' },
});
export function appMarkRateLimit(req, res, next) { return appMarkLimiter(req, res, next); }

router.get('/:restaurantId/staff-app/me', ...staffAppGate(), staffApp.me);

// Push is not HR- or Ops-specific: staff-app flag alone.
router.post('/:restaurantId/staff-app/me/devices', ...staffAppGate(), staffApp.registerDevice);
router.delete('/:restaurantId/staff-app/me/devices/:token', ...staffAppGate(), staffApp.unregisterDevice);

router.post('/:restaurantId/staff-app/mark', ...hrGate(appMarkRateLimit), selfieUpload.single('selfie'), staffApp.mark);
router.post('/:restaurantId/staff-app/team/:staffId/mark', ...hrGate(requireTeamRole, appMarkRateLimit), selfieUpload.single('selfie'), staffApp.markForTeamMember);
router.get('/:restaurantId/staff-app/consent', ...hrGate(), staffApp.getConsent);
router.post('/:restaurantId/staff-app/consent', ...hrGate(), staffApp.acceptConsent);

router.get('/:restaurantId/staff-app/me/today', ...hrGate(), staffApp.myToday);
router.get('/:restaurantId/staff-app/me/attendance', ...hrGate(), staffApp.myAttendance);
router.get('/:restaurantId/staff-app/me/money', ...hrGate(), staffApp.myMoney);
router.get('/:restaurantId/staff-app/me/payslips', ...hrGate(), staffApp.myPayslips);
router.get('/:restaurantId/staff-app/me/payslips/:runId', ...hrGate(), staffApp.myPayslip);
router.get('/:restaurantId/staff-app/team/today', ...hrGate(requireTeamRole), staffApp.teamToday);
router.post('/:restaurantId/staff-app/me/leave', ...hrGate(), staffApp.applyLeave);
router.get('/:restaurantId/staff-app/me/leave', ...hrGate(), staffApp.myLeave);
router.post('/:restaurantId/staff-app/me/leave/:id/cancel', ...hrGate(), staffApp.cancelLeave);
router.get('/:restaurantId/staff-app/team/leave', ...hrGate(requireTeamRole), staffApp.teamLeave);
router.post('/:restaurantId/staff-app/team/leave/:id/approve', ...hrGate(requireManagerRole), staffApp.approveLeaveRequest);
router.post('/:restaurantId/staff-app/team/leave/:id/reject', ...hrGate(requireManagerRole), staffApp.rejectLeaveRequest);
router.post('/:restaurantId/staff-app/me/advance', ...hrGate(), staffApp.askAdvance);
router.get('/:restaurantId/staff-app/me/advance', ...hrGate(), staffApp.myAdvance);
router.post('/:restaurantId/staff-app/me/advance/:id/cancel', ...hrGate(), staffApp.cancelAdvance);
router.get('/:restaurantId/staff-app/team/advance', ...hrGate(requireTeamRole), staffApp.teamAdvance);
router.post('/:restaurantId/staff-app/team/advance/:id/approve', ...hrGate(requireManagerRole), staffApp.approveAdvanceRequest);
router.post('/:restaurantId/staff-app/team/advance/:id/reject', ...hrGate(requireManagerRole), staffApp.rejectAdvanceRequest);
// Ops, not HR: gated on flags.ops alone.
router.get('/:restaurantId/staff-app/ops/today', ...staffAppGate(requireOpsFlag), staffApp.myOpsToday);
router.get('/:restaurantId/staff-app/me/ops-score', ...staffAppGate(requireOpsFlag), staffApp.myOpsScore);

export default router;
