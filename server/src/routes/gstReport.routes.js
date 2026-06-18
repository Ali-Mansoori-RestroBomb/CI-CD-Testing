import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getGstReport } from '../controllers/gstReport.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Operational/compliance endpoint — no plan gate (free tier).
router.get(
  '/:restaurantId/reports/gst',
  requireOwnerOrManager,
  getGstReport
);

export default router;
