/**
 * Payment controller — handles payment order creation, verification, and webhooks.
 * All public endpoints (no auth) — customers call these from the PWA.
 */
import crypto from 'crypto';
import QRCode from 'qrcode';
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import Restaurant from '../models/Restaurant.js';
import {
  createPaymentOrder as createGatewayOrder,
  verifyPaymentSignature,
  getGatewayOrderStatus,
  getPublicPaymentConfig,
} from '../services/payment.service.js';
import { printOrderReceipt, PRINT_RESTAURANT_FIELDS } from '../services/printer.service.js';
import { printOrderKOT } from '../services/kot.service.js';
import { sendPushForNewOrder } from '../services/push.service.js';
import { hasPlanFeature } from '../config/plans.js';
import { staffRoom } from '../sockets/rooms.js';

/**
 * Mark a single order paid (idempotent) and, if it was awaiting payment, send it
 * to the kitchen (emit + push + print). Used by the redirect/QR status-confirm
 * flow (PhonePe v2). Kept standalone to avoid disturbing verifyPayment's live path.
 */
export async function markOrderPaid(order, restaurantId, io, { gatewayPaymentId } = {}) {
  if (order.payment?.status === 'paid') return; // idempotent
  order.payment.status = 'paid';
  order.payment.paidAt = new Date();
  if (gatewayPaymentId) order.payment.gatewayPaymentId = gatewayPaymentId;
  order.paymentMethod = 'online';
  const wasPending = order.status === 'payment_pending';
  if (wasPending) order.status = 'received';
  await order.save();
  if (wasPending) {
    if (io) io.to(`restaurant:${restaurantId}`).emit('order:new', order.toObject());
    sendPushForNewOrder(restaurantId, order).catch((err) => console.error('[push] New-order notification failed:', err?.message));
    const restaurant = await Restaurant.findById(restaurantId).select(PRINT_RESTAURANT_FIELDS).lean();
    await printOrderReceipt(order, restaurant);
    await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
  }
}

/**
 * POST /api/v1/public/restaurants/:restaurantId/payments/status  Body: { orderId }
 * Confirms a redirect-flow (PhonePe v2) payment by querying the gateway status API.
 * COMPLETED → marks the order paid (idempotent). Never marks paid on PENDING/FAILED.
 */
export async function confirmPaymentStatus(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { orderId } = req.body;
    if (!orderId) return res.status(400).json({ error: 'orderId required' });
    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (order.payment?.status === 'paid') return res.json({ status: 'paid' });
    if (!order.payment?.gatewayOrderId) return res.status(400).json({ error: 'No gateway order for this order' });

    const { state } = await getGatewayOrderStatus(restaurantId, { gatewayOrderId: order.payment.gatewayOrderId });
    if (state === 'COMPLETED') {
      await markOrderPaid(order, restaurantId, req.app.get('io'));
      return res.json({ status: 'paid' });
    }
    if (state === 'FAILED') {
      order.payment.status = 'failed';
      order.payment.failedAt = new Date();
      await order.save();
      return res.json({ status: 'failed' });
    }
    return res.json({ status: 'pending' });
  } catch (err) { next(err); }
}

/** In-memory set of processed webhook payment IDs for idempotency (use Redis in production). */
const processedWebhookPaymentIds = new Set();
const MAX_PROCESSED_IDS = 10000;
function wasProcessed(id) {
  if (processedWebhookPaymentIds.has(id)) return true;
  if (processedWebhookPaymentIds.size >= MAX_PROCESSED_IDS) {
    const first = processedWebhookPaymentIds.values().next().value;
    processedWebhookPaymentIds.delete(first);
  }
  processedWebhookPaymentIds.add(id);
  return false;
}

/**
 * GET /api/v1/public/restaurants/:restaurantId/payment-config
 * Returns public payment config for the customer PWA.
 */
export async function getPaymentConfig(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('paymentConfig plan.tier')
      .lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    // If not on Growth+, online payments not available
    if (!hasPlanFeature(restaurant, 'onlinePayments')) {
      return res.json({
        onlinePaymentsEnabled: false,
        dineInPaymentMode: 'post_pay',
        codEnabled: true,
        gateway: null,
        gatewayPublicKey: null,
      });
    }
    res.json(getPublicPaymentConfig(restaurant));
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/v1/public/restaurants/:restaurantId/payments/create-order
 * Creates a gateway payment order (Razorpay Order, Cashfree session, etc.)
 *
 * Body: { orderId?, sessionId?, amount }
 * - orderId: for pre-pay (single order payment)
 * - sessionId: for post-pay (pay entire session bill)
 * - amount: in paise (must match order/session total)
 */
export async function createPaymentOrderEndpoint(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { orderId, sessionId, amount } = req.body;

    if (!amount || amount < 100) {
      return res.status(400).json({ error: 'Amount must be at least ₹1 (100 paise)' });
    }

    const restaurant = await Restaurant.findById(restaurantId)
      .select('paymentConfig plan.tier name')
      .lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    if (!hasPlanFeature(restaurant, 'onlinePayments')) {
      return res.status(403).json({ error: 'Online payments require Growth plan' });
    }
    if (!restaurant.paymentConfig?.onlinePaymentsEnabled) {
      return res.status(400).json({ error: 'Online payments not enabled for this restaurant' });
    }

    // Validate amount matches order/session
    let receipt;
    if (orderId) {
      const order = await Order.findOne({ _id: orderId, restaurantId }).lean();
      if (!order) return res.status(404).json({ error: 'Order not found' });

      // Check for existing unpaid gateway order (prevent duplicates)
      if (order.payment?.gatewayOrderId && order.payment?.status === 'created') {
        return res.json({
          gatewayOrderId: order.payment.gatewayOrderId,
          amount: order.payment.amount,
          currency: order.payment.currency || 'INR',
          gatewayPublicKey: getPublicPaymentConfig(restaurant).gatewayPublicKey,
          gateway: restaurant.paymentConfig.activeGateway,
        });
      }

      const expectedAmount = Math.round(order.total * 100); // paise
      if (amount !== expectedAmount) {
        return res.status(400).json({ error: `Amount mismatch. Expected ₹${order.total}` });
      }
      receipt = `order_${order.orderNumber}`;
    } else if (sessionId) {
      const session = await TableSession.findOne({ _id: sessionId, restaurantId, endedAt: null }).lean();
      if (!session) return res.status(404).json({ error: 'Session not found or already closed' });

      // Check for existing unpaid session payment
      if (session.payment?.gatewayOrderId && session.payment?.status !== 'paid') {
        return res.json({
          gatewayOrderId: session.payment.gatewayOrderId,
          amount: session.payment.amount,
          currency: 'INR',
          gatewayPublicKey: getPublicPaymentConfig(restaurant).gatewayPublicKey,
          gateway: restaurant.paymentConfig.activeGateway,
        });
      }

      receipt = `session_${session._id}`;
    } else {
      return res.status(400).json({ error: 'orderId or sessionId required' });
    }

    const result = await createGatewayOrder(restaurantId, {
      amount,
      receipt,
      notes: { restaurantId, orderId, sessionId },
    });

    // Store gateway order ID on the order/session
    if (orderId) {
      await Order.updateOne(
        { _id: orderId },
        {
          $set: {
            'payment.gatewayOrderId': result.gatewayOrderId,
            'payment.amount': amount,
            'payment.currency': result.currency,
            'payment.status': 'created',
            'payment.method': restaurant.paymentConfig.activeGateway,
          },
          $inc: { 'payment.attempts': 1 },
        }
      );
    } else if (sessionId) {
      await TableSession.updateOne(
        { _id: sessionId },
        {
          $set: {
            'payment.gatewayOrderId': result.gatewayOrderId,
            'payment.amount': amount,
            'payment.method': restaurant.paymentConfig.activeGateway,
          },
        }
      );
    }

    // For redirect-flow gateways (PhonePe v2), also return a QR of the redirectUrl
    // so a shared kiosk/counter screen can display it for the customer to scan.
    let qrDataUrl;
    if (result.redirectUrl) {
      try { qrDataUrl = await QRCode.toDataURL(result.redirectUrl); } catch { qrDataUrl = undefined; }
    }

    res.json({
      gatewayOrderId: result.gatewayOrderId,
      amount: result.amount,
      currency: result.currency,
      gatewayPublicKey: result.gatewayPublicKey,
      gateway: restaurant.paymentConfig.activeGateway,
      // Extra fields some gateways return
      paymentSessionId: result.paymentSessionId,
      redirectUrl: result.redirectUrl,
      qrDataUrl,
      txnToken: result.txnToken,
    });
  } catch (err) {
    if (err.message?.includes('not configured')) {
      return res.status(400).json({ error: 'Payment gateway not configured. Please contact the restaurant.' });
    }
    next(err);
  }
}

/**
 * POST /api/v1/public/restaurants/:restaurantId/payments/verify
 * Verifies payment signature server-side, updates order/session, notifies kitchen.
 *
 * Body: { orderId?, sessionId?, gatewayOrderId, gatewayPaymentId, gatewaySignature }
 */
export async function verifyPayment(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const {
      orderId,
      sessionId,
      gatewayOrderId,
      gatewayPaymentId,
      gatewaySignature,
    } = req.body;

    if (!gatewayOrderId || !gatewayPaymentId) {
      return res.status(400).json({ error: 'gatewayOrderId and gatewayPaymentId required' });
    }

    const isValid = await verifyPaymentSignature(restaurantId, {
      gatewayOrderId,
      gatewayPaymentId,
      gatewaySignature,
    });

    if (!isValid) {
      // Update payment as failed
      if (orderId) {
        await Order.updateOne(
          { _id: orderId, restaurantId },
          { $set: { 'payment.status': 'failed', 'payment.failedAt': new Date(), 'payment.failureReason': 'Signature verification failed' } }
        );
      }
      return res.status(400).json({ error: 'Payment verification failed' });
    }

    const io = req.app.get('io');
    const now = new Date();

    if (orderId) {
      // Pre-pay: update order payment + transition to received
      const order = await Order.findOne({ _id: orderId, restaurantId });
      if (!order) return res.status(404).json({ error: 'Order not found' });

      order.payment.status = 'paid';
      order.payment.paidAt = now;
      order.payment.gatewayPaymentId = gatewayPaymentId;
      order.payment.gatewaySignature = gatewaySignature;

      // If order was waiting for payment, send it to kitchen now
      if (order.status === 'payment_pending') {
        order.status = 'received';
        await order.save();

        // Notify kitchen
        if (io) {
          io.to(`restaurant:${restaurantId}`).emit('order:new', order.toObject());
        }
        sendPushForNewOrder(restaurantId, order).catch((err) => console.error('[push] New-order notification failed:', err.message));

        // Print receipt
        const restaurant = await Restaurant.findById(restaurantId).select(PRINT_RESTAURANT_FIELDS).lean();
        await printOrderReceipt(order, restaurant);
        await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
      } else {
        await order.save();
      }

      // Notify customer
      if (io) {
        io.of('/customer').to(`order:${order._id}`).emit('payment:completed', {
          orderId: order._id,
          paymentStatus: 'paid',
          method: order.payment.method,
        });
        // Notify restaurant dashboard. Staff room, not the shared one: what was
        // paid and how is not for a kitchen screen.
        io.to(staffRoom(restaurantId)).emit('payment:completed', {
          orderId: order._id,
          sessionId: order.sessionId,
          method: order.payment.method,
          amount: order.payment.amount,
        });
      }

      return res.json({ success: true, paymentStatus: 'paid', orderId: order._id });
    }

    if (sessionId) {
      // Post-pay: update session payment status
      const session = await TableSession.findOne({ _id: sessionId, restaurantId });
      if (!session) return res.status(404).json({ error: 'Session not found' });

      session.payment = {
        ...session.payment,
        status: 'paid',
        gatewayPaymentId,
        paidAt: now,
      };
      await session.save();

      // Mark all orders in this session as paid
      await Order.updateMany(
        { sessionId, restaurantId, 'payment.status': { $ne: 'paid' } },
        {
          $set: {
            'payment.status': 'paid',
            'payment.paidAt': now,
            'payment.gatewayPaymentId': gatewayPaymentId,
            'payment.method': session.payment.method,
          },
        }
      );

      if (io) {
        // Notify customer
        io.of('/customer').to(`table:${restaurantId}:${session.tableId}`).emit('payment:completed', {
          sessionId,
          paymentStatus: 'paid',
          method: session.payment.method,
        });
        // Notify restaurant — staff room, same reason as above.
        io.to(staffRoom(restaurantId)).emit('payment:completed', {
          sessionId,
          tableId: session.tableId,
          method: session.payment.method,
          amount: session.payment.amount,
        });
      }

      return res.json({ success: true, paymentStatus: 'paid', sessionId });
    }

    return res.status(400).json({ error: 'orderId or sessionId required' });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/v1/webhooks/:gateway/:restaurantId
 * Webhook handler for payment gateways. Body is raw Buffer (middleware: express.raw).
 */
export async function gatewayWebhook(req, res, next) {
  try {
    const { restaurantId, gateway } = req.params;
    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody)) {
      return res.status(400).json({ error: 'Invalid webhook body' });
    }

    // Razorpay: verify signature and parse body
    if (gateway === 'razorpay') {
      const signature = req.headers['x-razorpay-signature'];
      const restaurant = await Restaurant.findById(restaurantId)
        .select('paymentConfig.razorpay.webhookSecret')
        .lean();
      const webhookSecret = restaurant?.paymentConfig?.razorpay?.webhookSecret;
      if (!signature || !webhookSecret) {
        return res.status(400).json({ error: 'Missing signature or webhook secret' });
      }
      const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
      const sigBuf = Buffer.from(signature, 'utf8');
      const expectedBuf = Buffer.from(expected, 'utf8');
      if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
        return res.status(400).json({ error: 'Invalid webhook signature' });
      }
    }

    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch (_) {
      return res.status(400).json({ error: 'Invalid JSON' });
    }

    // Razorpay webhook
    if (gateway === 'razorpay' && payload?.event === 'payment.captured') {
      const entity = payload.payload?.payment?.entity;
      if (!entity) return res.json({ status: 'ignored' });

      const gatewayOrderId = entity.order_id;
      const gatewayPaymentId = entity.id;

      if (wasProcessed(gatewayPaymentId)) {
        return res.json({ status: 'ok' });
      }

      // Find order by gateway order ID
      const order = await Order.findOne({
        restaurantId,
        'payment.gatewayOrderId': gatewayOrderId,
      });

      if (order && order.payment.status !== 'paid') {
        order.payment.status = 'paid';
        order.payment.paidAt = new Date();
        order.payment.gatewayPaymentId = gatewayPaymentId;

        if (order.status === 'payment_pending') {
          order.status = 'received';
          const io = req.app.get('io');
          if (io) {
            io.to(`restaurant:${restaurantId}`).emit('order:new', order.toObject());
          }
          sendPushForNewOrder(restaurantId, order).catch((err) => console.error('[push] New-order notification failed:', err.message));
          const restaurant = await Restaurant.findById(restaurantId).select(PRINT_RESTAURANT_FIELDS).lean();
          await printOrderReceipt(order, restaurant);
          await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
        }
        await order.save();
      }

      // Check session-level payment too
      if (!order) {
        const session = await TableSession.findOne({
          restaurantId,
          'payment.gatewayOrderId': gatewayOrderId,
        });
        if (session && session.payment?.status !== 'paid') {
          session.payment.status = 'paid';
          session.payment.paidAt = new Date();
          session.payment.gatewayPaymentId = gatewayPaymentId;
          await session.save();

          await Order.updateMany(
            { sessionId: session._id, restaurantId, 'payment.status': { $ne: 'paid' } },
            {
              $set: {
                'payment.status': 'paid',
                'payment.paidAt': new Date(),
                'payment.gatewayPaymentId': gatewayPaymentId,
                'payment.method': session.payment.method,
              },
            }
          );
        }
      }
    }

    // Always return 200 to acknowledge the webhook
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('[webhook] Payment webhook error:', err);
    res.json({ status: 'error' });
  }
}
