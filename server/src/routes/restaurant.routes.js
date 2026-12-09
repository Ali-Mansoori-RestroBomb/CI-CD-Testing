import express from 'express';
import multer from 'multer';
import { requireOwner, requireOwnerOrManager, requireRestaurant, requireTableMapOrBilling, requireOrderCancel } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import * as restaurantController from '../controllers/restaurant.controller.js';
import * as selfOrderQrController from '../controllers/selfOrderQr.controller.js';
import { exportData } from '../controllers/dataExport.controller.js';
import { auditMiddleware } from '../middleware/audit.middleware.js';
import sessionsRouter from './sessions.routes.js';
import { requireCancelPassword } from '../middleware/cancelLock.middleware.js';
import { cancelOrder, voidOrderItem, decrementOrderItem, addOrderRound, updateOrderCustomer } from '../controllers/order.controller.js';
import kioskRoutes from './kiosk.routes.js';
import { listPosDevices, setPosDeviceArea } from '../controllers/posDevices.controller.js';
import { getHub, setHub } from '../controllers/hubDesignation.controller.js';
import { recoverFromLog } from '../controllers/hubRecovery.controller.js';

const router = express.Router();

// Memory storage, 5 MB. A shift's op-log is tens of KB; a file larger than this is not
// one of ours and is better refused than read into the API process.
const oplogUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

router.get('/me', requireRestaurant, restaurantController.getMe);
router.get('/me/logo-print', requireRestaurant, restaurantController.getLogoPrint);
router.patch('/me/onboarding', requireOwnerOrManager, restaurantController.updateOnboarding);
router.get('/me/delivery-qr', requireRestaurant, restaurantController.getDeliveryQR);
router.get('/me/self-order-qr', requireOwnerOrManager, selfOrderQrController.getSelfOrderQr);
router.get('/me/self-order-qr.pdf', requireOwnerOrManager, selfOrderQrController.getSelfOrderQrPdf);
router.patch('/me', requireOwnerOrManager, requireActivePlan, restaurantController.patchMe);
router.post('/me/settings/test-print', requireOwner, requireActivePlan, restaurantController.testPrint);
// Logo + its print-ready 1-bit derivatives. The client downscales and thresholds
// the image before sending, so the payload is a ~few-KB monochrome PNG plus its
// packed raster — comfortably inside the 1MB global JSON limit.
router.put('/me/logo', requireOwner, restaurantController.uploadLogo);
// Direct QR upload — the field used to demand a hosted URL (#23).
router.put('/me/upi-qr', requireOwner, restaurantController.uploadUpiQr);
// Name a paired print device and assign the printers it drives (#30).
router.patch('/me/print-agent/:agentId', requireOwner, restaurantController.updatePrintAgent);
// Exchange a password for a short-lived inventory unlock grant (#5).
// Owner OR manager — whoever is allowed to edit stock must be able to unlock it.
router.post('/me/inventory/unlock', requireOwnerOrManager, restaurantController.unlockInventory);
router.patch('/me/settings/assistant', requireOwner, restaurantController.updateAssistantSettings);
router.post('/me/push-subscription', requireOwner, restaurantController.saveOwnerPushSubscriptionHandler);
router.post('/me/send-marketing-push', requireOwner, requireActivePlan, requirePlanFeature('push'), restaurantController.sendMarketingPush);
router.get('/me/payment-config', requireOwner, restaurantController.getPaymentConfigOwner);
router.patch('/me/payment-config', requireOwner, requireActivePlan, requirePlanFeature('onlinePayments'), restaurantController.updatePaymentConfig);
router.get('/me/frequent-items', requireRestaurant, requireActivePlan, restaurantController.getFrequentItems);
router.get('/me/ordering-flow', requireOwner, requireActivePlan, restaurantController.getOrderingFlow);
router.put(
  '/me/ordering-flow',
  requireOwner,
  requireActivePlan,
  requirePlanFeature('decisionTree'),
  restaurantController.updateOrderingFlow
);
router.get('/me/guided-flow', requireRestaurant, requireActivePlan, restaurantController.getGuidedFlow);
router.put(
  '/me/guided-flow',
  requireOwner,
  requireActivePlan,
  requirePlanFeature('decisionTree'),
  restaurantController.updateGuidedFlow
);
router.get('/me/fast-pos-flow', requireRestaurant, requireActivePlan, restaurantController.getFastPosFlow);
router.put(
  '/me/fast-pos-flow',
  requireOwner,
  requireActivePlan,
  requirePlanFeature('fastPos'),
  restaurantController.updateFastPosFlow
);

// ── Dismissed banner flags ──
router.patch('/me/dismissed-flags', requireOwner, restaurantController.updateDismissedFlags);

// ── Print agent ──
// Paired-device status is a shared operational view — visible to every restaurant role
// (owner/manager/supervisor/kitchen/captain/cashier), so the header pill works for everyone.
router.get('/me/print-agent/status', requireRestaurant, restaurantController.getPrintAgentStatus);
router.post('/me/print-agent-token', requireOwnerOrManager, restaurantController.generatePrintAgentToken);
router.delete('/me/print-agent/:agentId', requireOwnerOrManager, restaurantController.revokePrintAgent);
// Spec §14: the offlineMode plan feature (Growth+) "remains the outer gate" — the hub
// is an upgrade within it, not a separate entitlement. Matches every comparable route
// (offline.routes.js, push, onlinePayments, decisionTree, fastPos above): stack
// requireActivePlan + requirePlanFeature('offlineMode') alongside flags.offlineHub,
// which setHub/getHub check themselves. Without this a restaurant on a plan with no
// offlineMode feature — but with the flag somehow set — could still read/write hub
// state through the API, even though nothing else about offline mode would work for it.
router.get('/me/hub', requireRestaurant, requireActivePlan, requirePlanFeature('offlineMode'), getHub);
router.put('/me/hub', requireOwnerOrManager, requireActivePlan, requirePlanFeature('offlineMode'), setHub);
// Recovery from a dead hub's op-log file (Task 8). Owner-only — this is a last-resort
// restore of a shift's takings, not a routine operational action.
router.post('/me/hub/recover', requireOwner, requireActivePlan, requirePlanFeature('offlineMode'),
  oplogUpload.single('oplog'), recoverFromLog);

// ── Kitchen screens (Android TV KDS pairing — Task 5) ──
router.get('/me/kds-devices', requireOwnerOrManager, restaurantController.getKdsDevices);
router.patch('/me/kds-devices/:deviceId', requireOwnerOrManager, restaurantController.updateKdsDevice);
router.delete('/me/kds-devices/:deviceId', requireOwnerOrManager, restaurantController.revokeKdsDevice);

// ── POS devices → service area mapping (counter printer routing — Task 4) ──
router.get('/me/pos-devices', requireOwnerOrManager, listPosDevices);
router.patch('/me/pos-devices/:deviceId', requireOwnerOrManager, setPosDeviceArea);

router.use('/sessions', sessionsRouter);

// ── Kiosk mode (self-order counter tablet) ──
router.use('/:rid', kioskRoutes);

// ── Data export (DPDPA §12 — 30-day export window) ──
router.get('/me/data/export', requireOwner, auditMiddleware('export.full'), exportData);
router.delete('/me/data', requireOwner, (_req, res) => res.status(501).json({ error: 'Not implemented yet', code: 'NOT_IMPLEMENTED' }));

// ── Order cancellation ──
// Spot-map cancel/void: floor + billing staff (owner/manager/supervisor/cashier) — NOT
// captain, who can touch a running order every other way below but does not write off a
// bill. Settled orders still require the acting user's password inside the controller.
// requireCancelPassword runs AFTER the role gate and the plan gate, so an outlet
// with the lock off pays nothing and a logged-out caller still gets 401 rather
// than a password prompt.
router.post('/:restaurantId/orders/:orderId/cancel', requireOrderCancel, requireActivePlan, requireCancelPassword, cancelOrder);
router.post('/:restaurantId/orders/:orderId/items/:itemId/cancel', requireOrderCancel, requireActivePlan, requireCancelPassword, voidOrderItem);
// "−" on the spot sheet — remove one unit (undo an accidental extra).
router.post('/:restaurantId/orders/:orderId/items/:itemId/decrement', requireTableMapOrBilling, requireActivePlan, decrementOrderItem);

// ── Flash POS token tabs ──
// Add a round to an open counter token ("continue order"), and label a token
// before it is settled. Same gate as the void/decrement pair above.
router.post('/:restaurantId/orders/:orderId/round', requireTableMapOrBilling, requireActivePlan, addOrderRound);
router.patch('/:restaurantId/orders/:orderId/customer', requireTableMapOrBilling, requireActivePlan, updateOrderCustomer);

export default router;
