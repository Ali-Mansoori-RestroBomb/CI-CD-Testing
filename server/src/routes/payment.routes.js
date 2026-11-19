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
// Redirect/QR-flow gateways (PhonePe v2) confirm by polling the gateway status API.
router.post(
  '/restaurants/:restaurantId/payments/status',
  paymentController.confirmPaymentStatus
);
// Kiosk / counter-QR customer gave up paying: switch to pay-at-counter or cancel.
router.post(
  '/restaurants/:restaurantId/payments/abandon',
  paymentController.abandonSelfPay
);

export default router;
