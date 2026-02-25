import express from 'express';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as paymentController from '../controllers/payment.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Public endpoints (no auth — called by customer PWA)
router.get(
  '/restaurants/:restaurantId/payment-config',
  paymentController.getPaymentConfig
);
router.post(
  '/restaurants/:restaurantId/payments/create-order',
  paymentController.createPaymentOrderEndpoint
);
router.post(
  '/restaurants/:restaurantId/payments/verify',
  paymentController.verifyPayment
);

export default router;
