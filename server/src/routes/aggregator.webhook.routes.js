import express from 'express';
import rateLimit from 'express-rate-limit';
import { verifyDynoHmac } from '../middleware/dynoHmac.middleware.js';
import {
  receiveOrders,
  receiveStatusUpdate,
} from '../controllers/aggregator.webhook.controller.js';

const router = express.Router();

// Per-route limiter: Dyno bursts during pushes, but 300/min is plenty even
// for a multi-outlet restaurant and shields us from a misbehaving upstream.
const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many webhook requests' },
});

// Raw-body parser for HMAC verification. Accept any content-type — Dyno sends
// application/json but we want to compute HMAC over the exact bytes regardless.
const rawJson = express.raw({ type: '*/*', limit: '1mb' });

router.post('/dyno', webhookLimiter, rawJson, verifyDynoHmac, receiveOrders);
router.post('/dyno/status', webhookLimiter, rawJson, verifyDynoHmac, receiveStatusUpdate);

export default router;
