import express from 'express';
import rateLimit from 'express-rate-limit';
import { verifyDynoToken } from '../middleware/dynoToken.middleware.js';
import {
  healthcheck,
  receiveOrders,
  pollOrderActions,
  reportOrderStatus,
  receiveOrderHistory,
  pollItemActions,
  receiveCatalog,
  reportItemStatus,
  reportCategoryStatus,
  receiveError,
} from '../controllers/aggregator.webhook.controller.js';

const router = express.Router();

const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many webhook requests' },
  keyGenerator: () => 'dyno-global',
});

// Healthcheck — public, no token. Used by Dyno's app to verify URL reachability.
router.get('/dyno/status', healthcheck);

// All other endpoints use token-in-path auth via verifyDynoToken.
const tokenRouter = express.Router({ mergeParams: true });
tokenRouter.use(webhookLimiter, express.json({ limit: '1mb' }), verifyDynoToken);

tokenRouter.post('/orders', receiveOrders);
tokenRouter.get('/:restaurantId/orders/status', pollOrderActions);
tokenRouter.post('/orders/:orderId/status', reportOrderStatus);
tokenRouter.post('/:restaurantId/orders/history', receiveOrderHistory);
tokenRouter.get('/:restaurantId/items', pollItemActions);
tokenRouter.post('/:restaurantId/items', receiveCatalog);
tokenRouter.post('/:restaurantId/items/status', reportItemStatus);
tokenRouter.post('/:restaurantId/categories/status', reportCategoryStatus);
tokenRouter.post('/errors', receiveError);

router.use('/dyno/:token', tokenRouter);

export default router;
