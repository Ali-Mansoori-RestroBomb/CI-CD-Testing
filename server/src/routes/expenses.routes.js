import express from 'express';
import multer from 'multer';
import { requireExpenseAccess, requireOwnerOrManager, requireRestaurantOwner } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import {
  createExpense, getExpense, listExpenses, voidExpense, editExpense, expensesSummary,
  listCategories, createCategory, archiveCategory, uploadReceipt,
  approveExpense, rejectExpense, listPending, getExpenseSettings, updateExpenseSettings,
} from '../controllers/expenses.controller.js';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

router.use(validateObjectId('restaurantId'));

// Categories
router.get('/:restaurantId/expenses/categories', requireExpenseAccess, listCategories);
router.post('/:restaurantId/expenses/categories', requireOwnerOrManager, createCategory);
router.post('/:restaurantId/expenses/categories/:id/archive', requireOwnerOrManager, validateObjectId('id'), archiveCategory);

// Receipt upload
router.post(
  '/:restaurantId/expenses/receipt',
  requireExpenseAccess,
  (req, res, next) => upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: err.message });
    }
    return next(err);
  }),
  uploadReceipt
);

// Summary (before :id so 'summary' is not captured as an id)
router.get('/:restaurantId/expenses/summary', requireExpenseAccess, expensesSummary);

// Approvals — must appear before /:id routes. Settings stay owner-only; pending/approve/reject
// let a manager through at the route layer too, since a manager may decide a supplier-credit
// bill (controller-level `decide()` still refuses a manager on anything that isn't a credit bill).
router.get('/:restaurantId/expenses/pending', requireOwnerOrManager, listPending);
router.get('/:restaurantId/expenses/settings', requireRestaurantOwner, getExpenseSettings);
router.put('/:restaurantId/expenses/settings', requireRestaurantOwner, updateExpenseSettings);
router.post('/:restaurantId/expenses/:id/approve', requireOwnerOrManager, validateObjectId('id'), approveExpense);
router.post('/:restaurantId/expenses/:id/reject', requireOwnerOrManager, validateObjectId('id'), rejectExpense);

// Ledger
router.post('/:restaurantId/expenses', requireExpenseAccess, createExpense);
router.get('/:restaurantId/expenses', requireExpenseAccess, listExpenses);
router.get('/:restaurantId/expenses/:id', requireExpenseAccess, validateObjectId('id'), getExpense);
router.post('/:restaurantId/expenses/:id/void', requireOwnerOrManager, validateObjectId('id'), voidExpense);
// Fix a mistaken date/amount/mode in place — owner/manager, audit-trailed (editHistory).
router.patch('/:restaurantId/expenses/:id', requireOwnerOrManager, validateObjectId('id'), editExpense);

export default router;
