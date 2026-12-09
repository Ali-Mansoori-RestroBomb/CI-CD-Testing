import express from 'express';
import { requireReports } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getGstReport } from '../controllers/gstReport.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Operational/compliance endpoint — no plan gate (free tier).
router.get(
  '/:restaurantId/reports/gst',
  requireReports,
  getGstReport
);

export default router;
