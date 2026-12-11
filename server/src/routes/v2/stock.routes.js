import express from 'express';
import multer from 'multer';
import { requireInventoryAccess } from '../../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../../middleware/planFeatures.js';
import { requireInventoryV2 } from '../../middleware/requireInventoryV2.js';
import { requireDailyRegisterV2 } from '../../middleware/requireDailyRegisterV2.js';
import { requirePurchasingV2 } from '../../middleware/requirePurchasingV2.js';
import * as stock from '../../controllers/v2/stock.controller.js';
import * as actions from '../../controllers/v2/stockActions.controller.js';
import * as ingredients from '../../controllers/v2/ingredient.controller.js';
import * as suppliers from '../../controllers/v2/suppliers.controller.js';
import * as register from '../../controllers/v2/register.controller.js';
import * as recipes from '../../controllers/v2/recipe.controller.js';
import * as purchasing from '../../controllers/v2/purchasing.controller.js';
import * as purchaseReceive from '../../controllers/v2/purchaseReceive.controller.js';
import { requireSupplierBillsV2 } from '../../middleware/requireSupplierBillsV2.js';
import * as bills from '../../controllers/v2/bills.controller.js';
import * as supplierLedger from '../../controllers/v2/supplierLedger.controller.js';
import * as reports from '../../controllers/v2/reports.controller.js';

/**
 * The v2 inventory router.
 *
 * mergeParams is required: this is mounted at '/:restaurantId/inventory/v2' on
 * the parent inventory router, and every controller reads req.params.restaurantId.
 *
 * The parent has already applied the inventory-password unlock to every mutating
 * method and validated :restaurantId. Do not re-apply either here, and do not
 * mount this router anywhere else — mounting it in app.js would skip both.
 */
const router = express.Router({ mergeParams: true });

const guards = [
  requireInventoryAccess,
  requireActivePlan,
  requirePlanFeature('inventory'),
  requireInventoryV2,
];

router.get('/stock', ...guards, stock.listStock);
router.get('/stock/:ingredientId/history', ...guards, stock.ingredientHistory);
router.post('/stock/:ingredientId/count', ...guards, actions.countStock);
router.post('/stock/:ingredientId/add', ...guards, actions.addStock);
router.post('/stock/:ingredientId/waste', ...guards, actions.wasteStock);
router.get('/stock/:ingredientId/produce', ...guards, actions.previewProduce);
router.post('/stock/:ingredientId/produce', ...guards, actions.produceStock);

router.post('/ingredients', ...guards, ingredients.createIngredientHandler);
router.patch('/ingredients/:ingredientId', ...guards, ingredients.updateIngredient);
router.delete('/ingredients/:ingredientId', ...guards, ingredients.deleteIngredient);

// Suppliers, their item memory and GST defaults (spec 2026-10-05 §6.1).
router.get('/suppliers', ...guards, suppliers.listSuppliers);
router.post('/suppliers', ...guards, suppliers.createSupplier);
router.patch('/suppliers/:supplierId', ...guards, suppliers.updateSupplier);
router.delete('/suppliers/:supplierId', ...guards, suppliers.deleteSupplier);
router.get('/suppliers/:supplierId/items', ...guards, suppliers.listSupplierItems);
router.get('/prefill', ...guards, suppliers.getPrefill);
router.get('/gst/suggest', ...guards, suppliers.gstSuggest);
router.get('/gst/rates', ...guards, suppliers.gstRates);

// Suggested par (S13) — the Brain's par_suggester is Growth+ (brainSuggestedPar),
// the same gate the legacy accept endpoints use.
const parGuards = [...guards, requirePlanFeature('brainSuggestedPar')];

router.post('/ingredients/accept-suggested-pars', ...parGuards, ingredients.acceptAllSuggestedPars);
router.post('/ingredients/:ingredientId/accept-suggested-par', ...parGuards, ingredients.acceptSuggestedPar);

router.get('/recipes', ...guards, recipes.listRecipes);
router.get('/recipes/:scope/:match', ...guards, recipes.getRecipe);
router.put('/recipes/:scope/:match', ...guards, recipes.saveRecipe);
router.delete('/recipes/:scope/:match', ...guards, recipes.deleteRecipe);
router.post('/recipes-preview', ...guards, recipes.previewDeduction);

// Reports are read-only and ship with the v2 screens — the base guards only.
router.get('/reports/stock', ...guards, reports.stockReport);
router.get('/reports/variance', ...guards, reports.varianceReport);
router.get('/reports/waste', ...guards, reports.wasteReport);

// The register ships DARK (spec §5.3) — a second flag on top of everything
// the rest of the v2 inventory router already requires.
const registerGuards = [...guards, requireDailyRegisterV2];

router.get('/register/:date', ...registerGuards, register.getRegister);
router.patch('/register/:date', ...registerGuards, register.patchRegister);
router.post('/register/:date/submit', ...registerGuards, register.submitRegister);
router.post('/register/:date/reopen', ...registerGuards, register.reopenRegister);

// Purchasing ships DARK (spec §5.3). Same stacking as the register above.
const purchasingGuards = [...guards, requirePurchasingV2];

router.get('/purchasing/suggestions', ...purchasingGuards, purchasing.getSuggestions);
router.get('/purchasing/orders', ...purchasingGuards, purchasing.listOrders);
router.post('/purchasing/orders', ...purchasingGuards, purchasing.createOrder);
router.get('/purchasing/orders/:poId', ...purchasingGuards, purchasing.getOrder);
router.patch('/purchasing/orders/:poId', ...purchasingGuards, purchasing.updateOrder);
router.post('/purchasing/orders/:poId/cancel', ...purchasingGuards, purchasing.cancelOrder);
router.post('/purchasing/orders/:poId/close', ...purchasingGuards, purchasing.closeOrder);
router.post('/purchasing/orders/:poId/send', ...purchasingGuards, purchasing.sendOrder);
router.post('/purchasing/orders/:poId/mark-sent', ...purchasingGuards, purchasing.markSent);
router.post('/purchasing/orders/:poId/confirm', ...purchasingGuards, purchasing.confirmOrder);
router.post('/purchasing/orders/:poId/receive', ...purchasingGuards, purchaseReceive.receiveOrder);
router.get('/purchasing/orders/:poId/timeline', ...purchasingGuards, purchasing.getTimeline);

// Supplier bills ship DARK (spec 2026-10-05 §9). `/bills/config` is declared
// before `/bills/:billId` so "config" is never read as a bill id.
const billGuards = [...guards, requireSupplierBillsV2];
// Supplier ledger (spec §15.3). Static `/suppliers/summary` sits beside
// `/suppliers/:supplierId/*` safely: no GET `/suppliers/:supplierId` exists.
router.get('/suppliers/summary', ...billGuards, supplierLedger.suppliersSummary);
router.get('/suppliers/:supplierId/ledger', ...billGuards, supplierLedger.supplierLedger);
router.post('/suppliers/:supplierId/payments', ...billGuards, supplierLedger.recordSupplierPayment);
router.get('/bills/config', ...billGuards, bills.billsConfig);
router.get('/bills', ...billGuards, bills.listBills);
router.post('/bills', ...billGuards, bills.createBill);
router.get('/bills/:billId', ...billGuards, bills.getBill);
router.patch('/bills/:billId', ...billGuards, bills.updateBill);
router.post('/bills/:billId/post', ...billGuards, bills.postBill);
router.post('/bills/:billId/void', ...billGuards, bills.voidBill);
router.post('/bills/:billId/extract', ...billGuards, bills.startBillExtraction);
const billUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
function handleBillFile(req, res, next) {
  billUpload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Each file must be 10 MB or less' });
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Upload one file at a time' });
    return res.status(400).json({ error: 'Add a photo or PDF of the bill first' });
  });
}
router.post('/bills/:billId/files', ...billGuards, handleBillFile, bills.addBillFile);
router.delete('/bills/:billId/files/:index', ...billGuards, bills.removeBillFile);

export default router;
