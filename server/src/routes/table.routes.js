import express from 'express';
import { requireOwnerOrManager, requireOrdersTableMap, requireTableMapOrBilling, requirePosPunch } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { coalesceRead } from '../services/readCoalescer.js';
import * as tableController from '../controllers/table.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'tableId', 'sessionId'));

router.get(
  '/:restaurantId/tables/for-order',
  requireOrdersTableMap,
  requireActivePlan,
  tableController.list
);
// Lucky-bill preview — is the NEXT settle free? (for the settle sheet to show ₹0 up-front)
router.get(
  '/:restaurantId/lucky-bill/next',
  requireTableMapOrBilling,
  tableController.luckyBillNext
);
// Table list feeds both the billing views (cashier) and the floor/table map (supervisor).
router.get(
  '/:restaurantId/tables',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.list
);
router.post(
  '/:restaurantId/tables',
  requireOwnerOrManager,
  requireActivePlan,
  tableController.create
);
router.post(
  '/:restaurantId/tables/bulk',
  requireOwnerOrManager,
  requireActivePlan,
  tableController.bulkCreate
);
router.get(
  '/:restaurantId/tables/csv-template',
  requireOwnerOrManager,
  requireActivePlan,
  tableController.getTableCsvTemplate
);
router.post(
  '/:restaurantId/tables/import-csv',
  requireOwnerOrManager,
  requireActivePlan,
  tableController.importTableCsv
);
router.patch(
  '/:restaurantId/tables/:tableId',
  requireOwnerOrManager,
  requireActivePlan,
  tableController.update
);
router.delete(
  '/:restaurantId/tables/:tableId',
  requireOwnerOrManager,
  requireActivePlan,
  tableController.remove
);
router.get(
  '/:restaurantId/tables/qr-pdf',
  requireOwnerOrManager,
  requireActivePlan,
  tableController.getQrPdf
);
router.get(
  '/:restaurantId/tables/waitlist-qr-pdf',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('waitlist'),
  tableController.getWaitlistCounterQrPdf
);
router.get(
  '/:restaurantId/tables/:tableId/qr-pdf',
  requireOwnerOrManager,
  requireActivePlan,
  tableController.getSingleTableQrPdf
);
router.get(
  '/:restaurantId/tables/:tableId/bill',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.getTableBill
);
// Punch-time pre-fill: the party a host most recently seated here off the
// waitlist, so the captain doesn't retype a number the guest already gave.
router.get(
  '/:restaurantId/tables/:tableId/pending-waitlist-guest',
  requirePosPunch,
  requireActivePlan,
  tableController.getPendingWaitlistGuest
);
router.get(
  '/:restaurantId/tables/:tableId/bill-pdf',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.getBillPdf
);
router.patch(
  '/:restaurantId/tables/:tableId/session-guest',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.patchSessionGuest
);
router.get(
  '/:restaurantId/tables/:tableId/invoice-pdf',
  requireTableMapOrBilling,
  requireActivePlan,
  requirePlanFeature('invoice'),
  tableController.getInvoicePdf
);
router.get(
  '/:restaurantId/tables/:tableId/invoice-escpos',
  requireTableMapOrBilling,
  requireActivePlan,
  requirePlanFeature('invoice'),
  tableController.getInvoiceEscpos
);
router.post(
  '/:restaurantId/tables/:tableId/invoice-email',
  requireTableMapOrBilling,
  requireActivePlan,
  requirePlanFeature('invoice'),
  tableController.postInvoiceEmail
);
router.post(
  '/:restaurantId/tables/:tableId/print-invoice',
  requireTableMapOrBilling,
  requireActivePlan,
  requirePlanFeature('invoice'),
  tableController.postPrintInvoice
);
// Deliberately NO requirePlanFeature('invoice') here, unlike every bill route
// around it: recording that a restaurant printed a slip for its own table is
// bookkeeping, not the invoice feature. On a base-tier store the server bill
// routes are plan-gated shut and its only working printer route is
// browser_print, which makes no other server call - gating this would stop the
// stamp firing for exactly the stores that print locally. (spec §7.3)
router.post(
  '/:restaurantId/tables/:tableId/bill-printed',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.markBillPrinted
);
router.post(
  '/:restaurantId/tables/:tableId/close-session',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.closeSession
);
// #308. requireOrdersTableMap, not requireTableMapOrBilling: answering a waiter
// call is floor work. A captain or supervisor with the table map is exactly who
// walks over, and the narrower billing gate would have sent them a bare
// "Forbidden" for clearing a badge.
router.post(
  '/:restaurantId/tables/:tableId/assistance/clear',
  requireOrdersTableMap,
  requireActivePlan,
  tableController.clearAssistance
);
router.post(
  '/:restaurantId/tables/:tableId/bill-done',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.markBillDone
);
// Discount is floor work, not back-office work. It sat behind requireOwnerOrManager
// while the SAME person could already discount a counter order at punch and at
// settle, so a supervisor or captain on a dine-in table tapped the settle sheet's
// discount picker — which the client renders for every role — and got a bare
// "Forbidden". Cashier is deliberately still out: they keep the counter path only.
//
// One gate, not two stacked: gates intersect, so leaving the narrow one on top
// would have vetoed the wider one. That stacking is how the rule drifted.
router.post(
  '/:restaurantId/tables/:tableId/discount',
  requireOrdersTableMap,
  requireActivePlan,
  tableController.applyDiscountPreset
);
router.post(
  '/:restaurantId/tables/:tableId/manual-discount',
  requireOrdersTableMap,
  requireActivePlan,
  tableController.postManualDiscount
);
router.delete(
  '/:restaurantId/tables/:tableId/manual-discount',
  requireOrdersTableMap,
  requireActivePlan,
  tableController.deleteManualDiscount
);
router.patch(
  '/:restaurantId/tables/:tableId/bill-items',
  requireOwnerOrManager,
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.patchBillItems
);
router.get(
  '/:restaurantId/bill-requests',
  requireTableMapOrBilling,
  requireActivePlan,
  coalesceRead('bill-requests'),
  tableController.getBillRequests
);
router.patch(
  '/:restaurantId/bill-requests/:sessionId/acknowledge',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.acknowledgeBillRequest
);
router.post(
  '/:restaurantId/tables/:tableId/transfer-session',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.transferSession
);
router.post(
  '/:restaurantId/tables/:tableId/transfer-preview',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.transferPreview
);

export default router;
