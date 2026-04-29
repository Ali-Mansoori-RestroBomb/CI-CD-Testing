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
// Keyed to a constant: without `trust proxy` configured globally, req.ip
// resolves to the LB/CF IP and the default per-IP key silently caps all
// traffic anyway — make that cap explicit and route-global.
const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many webhook requests' },
  keyGenerator: () => 'dyno-global',
});

// Raw-body parser for HMAC verification. Accept any content-type — Dyno sends
// application/json but we want to compute HMAC over the exact bytes regardless.
// `inflate: false` ensures HMAC runs over the wire bytes (matching how
// GitHub/Stripe webhooks verify); if Dyno ever sends Content-Encoding: gzip
// we'd otherwise hash inflated bytes and reject everything with 401.
const rawJson = express.raw({ type: '*/*', limit: '1mb', inflate: false });

router.post('/dyno', webhookLimiter, rawJson, verifyDynoHmac, receiveOrders);
router.post('/dyno/status', webhookLimiter, rawJson, verifyDynoHmac, receiveStatusUpdate);

export default router;
