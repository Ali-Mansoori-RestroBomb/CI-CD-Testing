import express from 'express';
import { requireReports } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getSalesReport } from '../controllers/salesReport.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Operational sales reports — no plan gate (free tier), same as GST.
router.get('/:restaurantId/reports/sales/:type', requireReports, getSalesReport);

export default router;
