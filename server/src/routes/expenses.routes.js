import express from 'express';
import multer from 'multer';
import { requireBilling, requireOwnerOrManager, requireOwner } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import {
  createExpense, getExpense, listExpenses, voidExpense, expensesSummary,
  listCategories, createCategory, archiveCategory, uploadReceipt,
  approveExpense, rejectExpense, listPending, getExpenseSettings, updateExpenseSettings,
} from '../controllers/expenses.controller.js';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

router.use(validateObjectId('restaurantId'));

// Categories
router.get('/:restaurantId/expenses/categories', requireBilling, listCategories);
router.post('/:restaurantId/expenses/categories', requireOwnerOrManager, createCategory);
router.post('/:restaurantId/expenses/categories/:id/archive', requireOwnerOrManager, validateObjectId('id'), archiveCategory);

// Receipt upload
router.post(
  '/:restaurantId/expenses/receipt',
  requireBilling,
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
router.get('/:restaurantId/expenses/summary', requireBilling, expensesSummary);

// Approvals (owner only) — must appear before /:id routes
router.get('/:restaurantId/expenses/pending', requireOwner, listPending);
router.get('/:restaurantId/expenses/settings', requireOwner, getExpenseSettings);
router.put('/:restaurantId/expenses/settings', requireOwner, updateExpenseSettings);
router.post('/:restaurantId/expenses/:id/approve', requireOwner, validateObjectId('id'), approveExpense);
router.post('/:restaurantId/expenses/:id/reject', requireOwner, validateObjectId('id'), rejectExpense);

// Ledger
router.post('/:restaurantId/expenses', requireBilling, createExpense);
router.get('/:restaurantId/expenses', requireBilling, listExpenses);
router.get('/:restaurantId/expenses/:id', requireBilling, validateObjectId('id'), getExpense);
router.post('/:restaurantId/expenses/:id/void', requireOwnerOrManager, validateObjectId('id'), voidExpense);

export default router;
