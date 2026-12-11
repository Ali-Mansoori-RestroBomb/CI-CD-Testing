import express from 'express';
import {
  requireOrdersTableMap,
  requireKitchen,
  requireOrdersOps,
  requireTableMapOrBilling,
  authenticate,
  requireRestaurantRole,
  requireOwnerOrManager,
  requirePosPunch,
  requireVoiceSpeaker,
} from '../middleware/auth.middleware.js';
import { kdsScreenOr } from '../middleware/deviceAuth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { coalesceRead } from '../services/readCoalescer.js';
import * as orderController from '../controllers/order.controller.js';
import { approveOrder, rejectOrder } from '../controllers/orderApproval.controller.js';
import * as kdsController from '../controllers/kds.controller.js';
import kdsVoice from '../controllers/kdsVoice.instance.js';
import posVoice from '../controllers/posVoice.instance.js';
import posVoiceTurn from '../controllers/posVoiceTurn.instance.js';
import posVoiceGuest from '../controllers/posVoiceGuest.instance.js';
import { TURN_ROUTE } from '../services/voice/turnContract.js';
import { requireVoiceSpine } from '../middleware/voiceSpine.middleware.js';
import {
  getKitchenQueues,
  kitchenVoiceAction,
} from '../controllers/kitchenQueue.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'orderId'));

router.get(
  '/:restaurantId/orders/pipeline-counts',
  requireKitchen,
  requireActivePlan,
  orderController.pipelineCounts
);
router.get(
  '/:restaurantId/orders/summary',
  requireKitchen,
  requireActivePlan,
  orderController.ordersSummary
);
// Chotu K1 (#174): each chef's work queue. Staff only — deliberately NOT behind
// kdsScreenOr: a TV lifted from the kitchen has no business reading who is
// cooking what (see routes/kdsRouteScope.test.js).
router.get(
  '/:restaurantId/orders/kitchen/queues',
  requireKitchen,
  requireActivePlan,
  getKitchenQueues
);
router.post(
  '/:restaurantId/orders/kitchen/voice-action',
  requireKitchen,
  requireActivePlan,
  kitchenVoiceAction
);
// Order list also feeds the QSR counter view on TablesPage (cashier) → include cashier.
// Also the board itself: a paired Android TV reads this with a device token
// (kdsScreenOr). Adding a route to that set widens what a stolen TV can reach —
// see the refusal list in routes/kdsRouteScope.test.js before doing it.
router.get(
  '/:restaurantId/orders',
  kdsScreenOr(requireOrdersOps),
  requireActivePlan,
  // After the gates: identical polls from several tills share one computation.
  coalesceRead('orders'),
  orderController.listOrders
);
router.get(
  '/:restaurantId/orders/active-by-table',
  requireTableMapOrBilling,
  requireActivePlan,
  coalesceRead('active-by-table'),
  orderController.getActiveOrdersByTable
);
router.get(
  '/:restaurantId/seating-suggestions',
  requireOrdersTableMap,
  requireActivePlan,
  requirePlanFeature('waitlist'),
  orderController.getSeatingSuggestions
);
router.post(
  '/:restaurantId/orders/manual',
  requirePosPunch,
  requireActivePlan,
  orderController.createManualOrder
);
router.post(
  '/:restaurantId/orders/print',
  requirePosPunch,
  requireActivePlan,
  orderController.printOrderEscpos
);
router.get(
  '/:restaurantId/orders/:orderId/receipt-escpos',
  requireOrdersTableMap,
  requireActivePlan,
  orderController.getOrderReceiptEscpos
);
// Unified kitchen board (flags.unifiedKds). Opened to a paired screen like every
// board route — and with requireOrdersOps, the SAME rule for every role that can
// see the board (spec §2.4): no more cashier-can-advance-but-not-tick.
// `kds/done-many` has no `:orderId` and is registered BEFORE the
// `/:restaurantId/orders/:orderId/...` routes below so nothing with a
// single-segment `:orderId` param could ever shadow it.
router.post(
  '/:restaurantId/orders/kds/done-many',
  kdsScreenOr(requireOrdersOps),
  requireActivePlan,
  kdsController.kdsDoneMany
);
router.post(
  '/:restaurantId/orders/:orderId/kds/done',
  kdsScreenOr(requireOrdersOps),
  requireActivePlan,
  kdsController.kdsDone
);
router.post(
  '/:restaurantId/orders/:orderId/kds/undo',
  kdsScreenOr(requireOrdersOps),
  requireActivePlan,
  kdsController.kdsUndo
);

// Status transitions drive both KDS and the QSR counter collect-payment flow (cashier).
router.patch(
  '/:restaurantId/orders/:orderId/status',
  kdsScreenOr(requireOrdersOps),
  requireActivePlan,
  orderController.updateOrderStatus
);
router.patch(
  '/:restaurantId/orders/:orderId/wave-done',
  kdsScreenOr(requireKitchen),
  requireActivePlan,
  orderController.markWaveDone
);
router.post(
  '/:restaurantId/orders/wave-done-batch',
  kdsScreenOr(requireKitchen),
  requireActivePlan,
  orderController.markWaveDoneBatch
);
router.post(
  '/:restaurantId/orders/mark-cafe-items-done',
  kdsScreenOr(requireKitchen),
  requireActivePlan,
  orderController.markCafeItemsDone
);
// Reject and Start-all on the kitchen board. Both controllers survived commit
// b89fe2cf; these two registrations did not, so the buttons in RailView/CafeView
// have been 404ing ever since. Restored with their original guard.
router.patch(
  '/:restaurantId/orders/:orderId/kitchen-reject',
  kdsScreenOr(requireKitchen),
  requireActivePlan,
  orderController.kitchenReject
);
// requireOrdersOps, not requireKitchen: this batches the same received →
// preparing transition as PATCH /orders/:orderId/status, so the two must agree.
// Under the guard it was restored with, a cashier on the counter view could
// advance one ticket and got a 403 pressing Start-all.
router.post(
  '/:restaurantId/orders/bulk-status',
  kdsScreenOr(requireOrdersOps),
  requireActivePlan,
  orderController.bulkStatus
);
router.post(
  '/:restaurantId/orders/mark-items-served',
  // The cafe board's Serve / DONE ALL buttons — a paired screen must reach this
  // like the other board routes, or every tap on a TV 401s and looks dead.
  kdsScreenOr(requireKitchen),
  requireActivePlan,
  orderController.markItemsServed
);
router.patch(
  '/:restaurantId/orders/:orderId/assign-rider',
  requireOrdersTableMap,
  requireActivePlan,
  orderController.assignRider
);
router.post(
  '/:restaurantId/orders/:orderId/dispatch',
  requireOrdersTableMap,
  requireActivePlan,
  orderController.dispatchOrderController
);
router.post(
  '/:restaurantId/orders/:orderId/reconcile',
  requireOwnerOrManager,
  requireActivePlan,
  orderController.reconcileOrderController,
);
router.get(
  '/:restaurantId/orders/:orderId/audit',
  requireOwnerOrManager,
  requireActivePlan,
  orderController.getOrderAudit,
);
router.post(
  '/:restaurantId/sessions/:sessionId/split-bill',
  requireOrdersTableMap,
  requireActivePlan,
  requirePlanFeature('splitBill'),
  orderController.splitBill
);
router.post(
  '/:restaurantId/orders/:orderId/settle',
  requireOrdersTableMap,
  requireActivePlan,
  orderController.settleCounterOrder
);
// Fast POS "Send Bill" — same permission boundary as settle itself, since this is
// the step immediately before it in the same cashier workflow.
router.post(
  '/:restaurantId/orders/:orderId/request-bill',
  requireOrdersTableMap,
  requireActivePlan,
  orderController.requestOrderBill
);
router.post(
  '/:restaurantId/orders/:orderId/move-to-table',
  // Same permission as taking an order — whoever can seat a guest can move one.
  requireOwnerOrManager,
  orderController.moveOrderToTable,
);

// General Accept / Reject for any pending_approval order (dine-in or room).
// Broader role gate than requireCaptain: owner / manager / cashier / kitchen / supervisor.
router.patch(
  '/:restaurantId/orders/:orderId/approve',
  [authenticate, requireRestaurantRole('owner', 'manager', 'cashier', 'kitchen', 'supervisor')],
  requireActivePlan,
  approveOrder
);
router.patch(
  '/:restaurantId/orders/:orderId/reject',
  [authenticate, requireRestaurantRole('owner', 'manager', 'cashier', 'kitchen', 'supervisor')],
  requireActivePlan,
  rejectOrder
);

router.get(
  '/:restaurantId/kds/plan',
  requireKitchen,
  requireActivePlan,
  kdsController.getKdsPlan
);

router.post(
  '/:restaurantId/kds/voice/utterance',
  requireKitchen,
  requireActivePlan,
  requireVoiceSpine,
  express.raw({ type: 'audio/wav', limit: '2mb' }),
  kdsVoice.postUtterance
);
router.post(
  '/:restaurantId/kds/voice/callout',
  requireKitchen,
  requireActivePlan,
  requireVoiceSpine,
  express.json({ limit: '256kb' }),
  kdsVoice.postCallout
);

// POS floor voice (Sling ears). Same-gate as Fast POS + the posVoice plan feature.
// The security boundary for money/kitchen is the underlying action route (/orders/manual,
// settle) which the client calls — voice only returns an action to apply. TTS-out reuses
// the Sling bubble's /floor/voice/speak, so there is no callout route here.
// requireVoiceSpeaker, not requireOrdersTableMap: the kitchen speaks here too
// (#265) — the controller gives a chef the kitchen grammar (C3).
router.post(
  '/:restaurantId/pos/voice/utterance',
  requireVoiceSpeaker,
  requireActivePlan,
  requirePlanFeature('posVoice'),
  requireVoiceSpine,
  express.raw({ type: 'audio/wav', limit: '2mb' }),
  posVoice.postUtterance
);
// C1 turn (F3, #172): the device sends what was said; the server applies it to
// the draft it holds and answers with what to say back. Same gates as the
// utterance route; flags.posVoiceServerDraft is checked in the controller so a
// store without it gets a coded 403 rather than a missing route.
router.post(
  TURN_ROUTE,
  requireOrdersTableMap,
  requireActivePlan,
  requirePlanFeature('posVoice'),
  requireVoiceSpine,
  express.raw({ type: 'audio/wav', limit: '2mb' }),
  posVoiceTurn.postTurn
);
// What this person's server draft holds now, so a second device can show it (#264).
router.get(
  '/:restaurantId/pos/voice/draft',
  requireOrdersTableMap,
  requireActivePlan,
  requirePlanFeature('posVoice'),
  requireVoiceSpine,
  posVoiceTurn.getDraft
);
// F6 guest-assist (#176): un-addressed speech inside the window between "table
// chalu kar do" and the punch. Same gates as the turn route; the flag is checked
// in the controller (404 before any STT when off). Stores nothing.
router.post(
  '/:restaurantId/pos/voice/guest',
  requireOrdersTableMap,
  requireActivePlan,
  requirePlanFeature('posVoice'),
  requireVoiceSpine,
  express.raw({ type: 'audio/wav', limit: '2mb' }),
  posVoiceGuest.postGuest
);
router.post(
  '/:restaurantId/pos/voice/correction',
  requireOrdersTableMap,
  requireActivePlan,
  requirePlanFeature('posVoice'),
  requireVoiceSpine,
  express.json({ limit: '64kb' }),
  posVoice.postCorrection
);

export default router;
