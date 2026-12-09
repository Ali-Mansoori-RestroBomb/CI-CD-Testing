/**
 * Payment controller — handles payment order creation, verification, and webhooks.
 * All public endpoints (no auth) — customers call these from the PWA.
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import QRCode from 'qrcode';
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import { decryptSecret } from '../utils/encryption.js';
import Restaurant from '../models/Restaurant.js';
import {
  createPaymentOrder as createGatewayOrder,
  verifyPaymentSignature,
  getGatewayOrderStatus,
  getPublicPaymentConfig,
} from '../services/payment.service.js';
import { printOrderReceipt, PRINT_RESTAURANT_FIELDS } from '../services/printer.service.js';
import { printOrderKOT } from '../services/kot.service.js';
import { shouldSkipAppBill } from '../utils/intake.js';
import { sendPushForNewOrder } from '../services/push.service.js';
import { hasPlanFeature } from '../config/plans.js';
import { computeSessionBill } from '../services/sessionBill.service.js';
import { staffRoom, emitToBoards } from '../sockets/rooms.js';

/** Wrap every value so a client-supplied "$foo" is never read as a field path in a pipeline update. */
const lit = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, { $literal: v }]));

/**
 * ONE paid path for every gateway flow (verify, webhook, PhonePe status confirm).
 *
 * A single atomic update flips payment.status to paid AND moves payment_pending ->
 * received, guarded on payment.status != 'paid'. Exactly one caller wins the claim;
 * only the winner (and only if the order really was payment_pending) runs the side
 * effects, so concurrent/duplicate deliveries can never double-punch or double-print.
 * The status flip is part of the claim, so a crash afterwards cannot leave an order
 * paid-but-never-punched; side effects are best-effort and individually isolated.
 *
 * @param {object} filter extra match (e.g. { _id } or { 'payment.gatewayOrderId', 'payment.amount' })
 * @param {object} set    extra fields to stamp, as dotted-path -> value
 * @returns {{ claimed: boolean, punched: boolean, order: object|null }}
 */
export async function settleOrderPayment(restaurantId, filter, set, io) {
  const now = new Date();
  const before = await Order.findOneAndUpdate(
    { restaurantId, 'payment.status': { $ne: 'paid' }, ...filter },
    [
      {
        $set: {
          // A gateway paid it, so it is never cash: an order switched to pay-at-counter
          // whose payment lands anyway would otherwise count bank money as drawer cash.
          paymentMethod: { $cond: [{ $eq: ['$paymentMethod', 'cash'] }, 'online', '$paymentMethod'] },
          ...lit({ 'payment.status': 'paid', 'payment.paidAt': now, ...set }),
          status: { $cond: [{ $eq: ['$status', 'payment_pending'] }, 'received', '$status'] },
        },
      },
    ],
    { new: false }
  ).select('_id status').lean();
  if (!before) return { claimed: false, punched: false, order: null };

  if (before.status === 'cancelled') {
    console.error(`[payment] PAYMENT LANDED ON A CANCELLED ORDER — refund needed: restaurant=${restaurantId} order=${before._id}`);
  }
  const order = await Order.findById(before._id);
  const punched = before.status === 'payment_pending';
  if (punched && order) await runPunchEffects(order, restaurantId, io);
  return { claimed: true, punched, order };
}

/** Kitchen/board side effects of a freshly paid pre-pay order. Each step isolated: one failure never skips the rest. */
async function runPunchEffects(order, restaurantId, io) {
  const step = async (name, fn) => {
    try { await fn(); } catch (err) { console.error(`[payment] ${name} failed for order ${order._id}:`, err?.message); }
  };
  let restaurant = null;
  await step('load-restaurant', async () => {
    restaurant = await Restaurant.findById(restaurantId).select(PRINT_RESTAURANT_FIELDS).lean();
  });
  await step('emit order:new', async () => { if (io) emitToBoards(io, restaurantId, 'order:new', order.toObject()); });
  await step('push', async () => {
    sendPushForNewOrder(restaurantId, order).catch((err) => console.error('[push] New-order notification failed:', err?.message));
  });
  if (restaurant) {
    // Prepaid app orders reach the kitchen through here. Same rule as punch and
    // approve: the customer already has the bill on their phone.
    if (!shouldSkipAppBill(order, restaurant)) await step('receipt', () => printOrderReceipt(order, restaurant));
    await step('kot', () => printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' }));
    await step('save kotPrints', () => order.save());
  }
}

/**
 * Session counterpart of settleOrderPayment: atomically claim the session as paid, then mark
 * ONLY the orders that existed when the gateway order was created (the amount paid covered
 * exactly those). Orders added afterwards stay unpaid. A session with no creation stamp
 * (created before the field existed) marks no orders and says so loudly.
 */
export async function settleSessionPayment(restaurantId, filter, set) {
  const now = new Date();
  const session = await TableSession.findOneAndUpdate(
    { restaurantId, 'payment.status': { $ne: 'paid' }, ...filter },
    { $set: { 'payment.status': 'paid', 'payment.paidAt': now, ...set } },
    { new: true }
  );
  if (!session) return { claimed: false, session: null };
  // Sessions whose gateway order predates the stamp (in flight at deploy) fall back to the old
  // behaviour, marking every unpaid order, and say so loudly.
  const cutoff = session.payment?.gatewayOrderCreatedAt;
  if (!cutoff) {
    console.error(`[payment] session ${session._id} has no gatewayOrderCreatedAt; marking ALL its unpaid orders paid (legacy behaviour)`);
  }
  await Order.updateMany(
    { sessionId: session._id, restaurantId, 'payment.status': { $ne: 'paid' }, ...(cutoff ? { createdAt: { $lte: cutoff } } : {}) },
    {
      $set: {
        'payment.status': 'paid',
        'payment.paidAt': now,
        'payment.gatewayPaymentId': set['payment.gatewayPaymentId'],
        'payment.method': session.payment.method,
      },
    }
  );
  return { claimed: true, session };
}

/**
 * POST /api/v1/public/restaurants/:restaurantId/payments/status  Body: { orderId }
 * Confirms a payment by querying the gateway status API (PhonePe v2 redirect flow,
 * Razorpay kiosk checkout — the backup for a late or lost webhook).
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

    const status = await getGatewayOrderStatus(restaurantId, { gatewayOrderId: order.payment.gatewayOrderId });
    const { state } = status;
    if (state === 'COMPLETED') {
      if (!(await settleFromGatewayStatus(order, restaurantId, status, req.app.get('io')))) {
        return res.json({ status: 'pending' });
      }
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

const sha256Hex = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

/** Constant-time check of a presented one-time token against its stored sha256. */
function tokenMatches(token, storedHash) {
  if (typeof token !== 'string' || !token || typeof storedHash !== 'string' || !storedHash) return false;
  const a = Buffer.from(sha256Hex(token), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Settle an order from a gateway status read (status poll, give-up check). Refuses
 * when the gateway reports a collected amount that is not what we asked for. Stamps
 * the gateway as the method: an order switched to pay-at-counter whose payment lands
 * anyway must read "paid online", or the counter collects the money a second time.
 * @returns {Promise<boolean>} true when the order is (now) paid
 */
async function settleFromGatewayStatus(order, restaurantId, status, io) {
  if (Number.isInteger(status.amount) && status.amount !== order.payment?.amount) {
    console.error(
      `[payment] gateway status amount MISMATCH, order NOT marked paid: restaurant=${restaurantId} order=${order._id} ` +
      `gatewayOrder=${order.payment?.gatewayOrderId} expected=${order.payment?.amount} got=${status.amount}`
    );
    return false;
  }
  const { claimed } = await settleOrderPayment(
    restaurantId,
    { _id: order._id },
    {
      paymentMethod: 'online',
      ...(status.gateway ? { 'payment.method': status.gateway } : {}),
      ...(status.gatewayPaymentId ? { 'payment.gatewayPaymentId': status.gatewayPaymentId } : {}),
    },
    io
  );
  if (claimed) return true;
  const now = await Order.findOne({ _id: order._id, restaurantId }).select('payment.status').lean();
  return now?.payment?.status === 'paid';
}

/** Surfaces that may give up on paying: the kiosk tablet / phone kiosk and the counter self-order QR. */
const SELF_PAY_INTAKES = ['kiosk', 'self_qr'];

/**
 * POST /api/v1/public/restaurants/:restaurantId/payments/abandon  Body: { orderId, action, clientToken }
 *
 * The customer gave up paying for a kiosk / counter-QR order (closed the payment
 * window, timed out). Before this, the order sat in payment_pending — never in the
 * kitchen — until the 30-min cron cancelled it, while the customer held a token.
 *
 *   action 'counter' -> pay-at-counter cash: status received, KOT prints.
 *   action 'cancel'  -> cancelled (the store's "Pay now" only mode).
 *
 * The gateway is asked first: a payment that landed is settled as paid, never
 * cancelled or turned into a cash debt. The switch itself is one conditional update
 * on (payment_pending, not paid), so a webhook racing it either wins (the order is
 * paid) or arrives after (settleOrderPayment marks it paid without a second punch).
 *
 * Which action a store allows is the kiosk's own setting, applied client-side: the
 * server never enforced "pay first" (a cash order can be placed directly), so this
 * endpoint adds no new way around it.
 */
export async function abandonSelfPay(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { orderId, action, clientToken } = req.body || {};
    if (typeof orderId !== 'string' || !mongoose.isValidObjectId(orderId)) return res.status(400).json({ error: 'orderId required' });
    if (!['counter', 'cancel'].includes(action)) return res.status(400).json({ error: "action must be 'counter' or 'cancel'" });

    const order = await Order.findOne({ _id: orderId, restaurantId }).select('+payment.clientTokenHash');
    if (!order) return res.status(404).json({ error: 'Order not found' });
    // Public endpoint and order ids are guessable from one's own: only the device that
    // started this payment (it holds create-order's one-time token) may cancel or
    // re-route the order. No token on record -> nobody may (fail closed).
    if (!tokenMatches(clientToken, order.payment?.clientTokenHash)) {
      return res.status(403).json({ error: 'This payment does not belong to this device' });
    }
    if (order.payment?.status === 'paid') return res.json({ status: 'paid' });
    if (!SELF_PAY_INTAKES.includes(order.intake)) {
      return res.status(400).json({ error: 'Only kiosk and counter self-order payments can be given up' });
    }
    if (order.status !== 'payment_pending') return res.status(409).json({ error: 'This order is no longer waiting for payment', orderStatus: order.status });

    const io = req.app.get('io');
    if (order.payment?.gatewayOrderId) {
      try {
        const status = await getGatewayOrderStatus(restaurantId, { gatewayOrderId: order.payment.gatewayOrderId });
        if (status.state === 'COMPLETED') {
          if (await settleFromGatewayStatus(order, restaurantId, status, io)) return res.json({ status: 'paid' });
          // The gateway took money we could not match to this order: never cancel or
          // re-route a paid order — staff must look at it.
          return res.status(409).json({ error: 'Payment received but needs a check at the counter', paymentReceived: true });
        }
      } catch (err) {
        console.error(`[payment] abandon: gateway status check failed for order ${order._id}:`, err?.message);
        // Never cancel blind: the payment may have landed. Pay-at-counter is safe to
        // proceed with — a payment that lands later is recorded as paid online on an
        // order the kitchen is already making.
        if (action === 'cancel') {
          return res.status(503).json({ error: 'Could not check the payment. Please try again.' });
        }
      }
    }

    const now = new Date();
    const set = action === 'counter'
      ? { status: 'received', paymentMethod: 'cash', 'payment.method': 'cash', 'payment.status': 'pending' }
      : {
          status: 'cancelled',
          'payment.status': 'failed',
          'payment.failedAt': now,
          'payment.failureReason': 'Customer did not complete payment',
          cancelReason: 'Payment not completed',
          cancelledBy: 'customer',
          cancelledAt: now,
        };
    const claimed = await Order.findOneAndUpdate(
      { _id: order._id, restaurantId, status: 'payment_pending', 'payment.status': { $ne: 'paid' } },
      { $set: set },
      { new: true }
    );
    if (!claimed) {
      const current = await Order.findOne({ _id: order._id, restaurantId }).select('status payment.status').lean();
      if (current?.payment?.status === 'paid') return res.json({ status: 'paid' });
      return res.status(409).json({ error: 'This order is no longer waiting for payment', orderStatus: current?.status });
    }

    if (action === 'counter') {
      await runPunchEffects(claimed, restaurantId, io);
      return res.json({ status: 'counter' });
    }
    if (io) emitToBoards(io, restaurantId, 'order:updated', claimed.toObject());
    return res.json({ status: 'cancelled' });
  } catch (err) { next(err); }
}

/** In-memory set of processed webhook payment IDs for idempotency (use Redis in production). */
const processedWebhookPaymentIds = new Set();
const MAX_PROCESSED_IDS = 10000;
function alreadyProcessed(id) {
  return processedWebhookPaymentIds.has(id);
}
/** Record a payment id only AFTER it was handled, so a failed attempt is retried, not skipped. */
function markProcessed(id) {
  if (processedWebhookPaymentIds.size >= MAX_PROCESSED_IDS) {
    const first = processedWebhookPaymentIds.values().next().value;
    processedWebhookPaymentIds.delete(first);
  }
  processedWebhookPaymentIds.add(id);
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
    let billCutoff;
    if (orderId) {
      const order = await Order.findOne({ _id: orderId, restaurantId }).lean();
      if (!order) return res.status(404).json({ error: 'Order not found' });
      // Public endpoint: never let anyone restart payment on a paid order — the write
      // below would otherwise put payment.status back to 'created' over a real payment.
      if (order.payment?.status === 'paid') return res.status(409).json({ error: 'This order is already paid' });

      const expectedAmount = Math.round(order.total * 100); // paise

      // Reuse an existing unpaid gateway order only while it still covers the CURRENT total;
      // otherwise a bill that changed would be charged (and later verified) at the old amount.
      if (
        order.payment?.gatewayOrderId &&
        order.payment?.status === 'created' &&
        order.payment.amount === expectedAmount
      ) {
        return res.json({
          gatewayOrderId: order.payment.gatewayOrderId,
          amount: order.payment.amount,
          currency: order.payment.currency || 'INR',
          gatewayPublicKey: getPublicPaymentConfig(restaurant).gatewayPublicKey,
          gateway: restaurant.paymentConfig.activeGateway,
        });
      }

      if (amount !== expectedAmount) {
        return res.status(400).json({ error: `Amount mismatch. Expected ₹${order.total}` });
      }
      receipt = `order_${order.orderNumber}`;
    } else if (sessionId) {
      const session = await TableSession.findOne({ _id: sessionId, restaurantId, endedAt: null }).lean();
      if (!session) return res.status(404).json({ error: 'Session not found or already closed' });
      if (session.payment?.status === 'paid') return res.status(409).json({ error: 'This bill is already paid' });

      // The amount is NEVER the client's: compute the table's bill exactly as the customer
      // sees it (public session status -> customerBill.grandTotal, same computeSessionBill),
      // over every live order in the session. A client-chosen amount let a ₹1 gateway
      // order settle the whole table (security review 2026-10-11).
      const sessionOrders = await Order.find({
        restaurantId,
        sessionId: session._id,
        orderType: { $in: ['dine_in', 'counter'] },
        status: { $ne: 'cancelled' },
      }).select('items subtotal total appliedOffer createdAt').lean();
      const billRestaurant = await Restaurant.findById(restaurantId).select('settings.gstRatePercent').lean();
      const expectedSessionAmount = Math.round(
        computeSessionBill(session, sessionOrders, billRestaurant?.settings?.gstRatePercent).grandTotal * 100,
      );
      if (!(expectedSessionAmount >= 100) || amount !== expectedSessionAmount) {
        return res.status(400).json({ error: `Amount mismatch. Expected ₹${(expectedSessionAmount / 100).toFixed(2)}` });
      }

      // What this payment covers: exactly the orders summed above. Settlement marks the
      // session's orders created at/before this cutoff, so it must be the newest order IN
      // the bill — not "now" after the gateway call (an order placed in between would be
      // marked paid without being in the amount).
      billCutoff = sessionOrders.reduce((max, o) => (o.createdAt && o.createdAt > max ? o.createdAt : max), new Date(0));

      // Reuse an existing unpaid session gateway order only while it covers the CURRENT bill,
      // and re-point its cutoff at that bill (an equal amount can hide a different order set).
      if (session.payment?.gatewayOrderId && session.payment?.status !== 'paid' && session.payment.amount === expectedSessionAmount) {
        const re = await TableSession.updateOne(
          { _id: session._id, restaurantId, 'payment.gatewayOrderId': session.payment.gatewayOrderId, 'payment.status': { $ne: 'paid' } },
          { $set: { 'payment.gatewayOrderCreatedAt': billCutoff } },
        );
        if (re.matchedCount === 0) return res.status(409).json({ error: 'This bill is already paid' });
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
    let clientToken;
    if (orderId) {
      // Guarded: a payment that landed between our read and this write must never be
      // overwritten back to 'created'.
      const w = await Order.updateOne(
        { _id: orderId, restaurantId, 'payment.status': { $ne: 'paid' } },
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
      if (w.matchedCount === 0) return res.status(409).json({ error: 'This order is already paid' });

      // One-time proof for /payments/abandon: set ONCE per order, by whoever creates
      // its first gateway order (the kiosk, milliseconds after placing it). Never
      // re-issued — not by the reuse branch above (no amount check) and not by a later
      // creation (anyone can make an order non-reusable, e.g. a bad /verify marks it
      // failed) — or a caller with only the order id could mint their own.
      const token = crypto.randomBytes(16).toString('hex');
      const t = await Order.updateOne(
        { _id: orderId, restaurantId, 'payment.clientTokenHash': { $exists: false } },
        { $set: { 'payment.clientTokenHash': sha256Hex(token) } }
      );
      if (t.modifiedCount === 1) clientToken = token;
    } else if (sessionId) {
      const w = await TableSession.updateOne(
        { _id: sessionId, restaurantId, 'payment.status': { $ne: 'paid' } },
        {
          $set: {
            'payment.gatewayOrderId': result.gatewayOrderId,
            'payment.gatewayOrderCreatedAt': billCutoff,
            'payment.amount': amount,
            'payment.method': restaurant.paymentConfig.activeGateway,
          },
        }
      );
      if (w.matchedCount === 0) return res.status(409).json({ error: 'This bill is already paid' });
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
      ...(clientToken ? { clientToken } : {}),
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
          { _id: orderId, restaurantId, 'payment.status': { $ne: 'paid' } },
          { $set: { 'payment.status': 'failed', 'payment.failedAt': new Date(), 'payment.failureReason': 'Signature verification failed' } }
        );
      }
      return res.status(400).json({ error: 'Payment verification failed' });
    }

    const io = req.app.get('io');

    if (orderId) {
      // Pre-pay: one atomic claim shared with the webhook. Bound to the gateway order that
      // was just signature-verified, so a valid payment for one order cannot settle another.
      const { claimed, order: claimedOrder } = await settleOrderPayment(
        restaurantId,
        { _id: orderId, 'payment.gatewayOrderId': gatewayOrderId },
        { 'payment.gatewayPaymentId': gatewayPaymentId, 'payment.gatewaySignature': gatewaySignature },
        io
      );
      let order = claimedOrder;
      if (!claimed) {
        // Lost the race / duplicate: fine if it is already paid, otherwise it is the wrong order.
        order = await Order.findOne({ _id: orderId, restaurantId });
        if (!order) return res.status(404).json({ error: 'Order not found' });
        if (order.payment?.status !== 'paid') {
          console.error(`[payment] verified payment does not match order: restaurant=${restaurantId} order=${orderId} gatewayOrder=${gatewayOrderId} payment=${gatewayPaymentId} orderGatewayOrder=${order.payment?.gatewayOrderId}`);
          return res.status(400).json({ error: 'Payment does not match this order' });
        }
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

      if (order.status === 'cancelled') {
        // Paid after the order was given up and cancelled: the money is recorded (and
        // logged for a refund) but this is not a successful order — never show a token.
        return res.status(409).json({ error: 'This order was cancelled. Please ask at the counter.', paymentStatus: 'paid', orderStatus: 'cancelled' });
      }
      return res.json({ success: true, paymentStatus: 'paid', orderId: order._id });
    }

    if (sessionId) {
      // Post-pay: atomic claim, bound to the verified gateway order.
      const { claimed, session: claimedSession } = await settleSessionPayment(
        restaurantId,
        { _id: sessionId, 'payment.gatewayOrderId': gatewayOrderId },
        { 'payment.gatewayPaymentId': gatewayPaymentId }
      );
      let session = claimedSession;
      if (!claimed) {
        session = await TableSession.findOne({ _id: sessionId, restaurantId });
        if (!session) return res.status(404).json({ error: 'Session not found' });
        if (session.payment?.status !== 'paid') {
          console.error(`[payment] verified payment does not match session: restaurant=${restaurantId} session=${sessionId} gatewayOrder=${gatewayOrderId} payment=${gatewayPaymentId} sessionGatewayOrder=${session.payment?.gatewayOrderId}`);
          return res.status(400).json({ error: 'Payment does not match this session' });
        }
      }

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
 * What a Razorpay webhook stamps on the order it settles. The method is set too: an
 * order switched to pay-at-counter whose payment lands anyway must read "paid online".
 */
export function razorpayPaidSet(gatewayPaymentId) {
  return { 'payment.gatewayPaymentId': gatewayPaymentId, 'payment.method': 'razorpay' };
}

/** Razorpay events that mean "the customer paid". Both carry payload.payment.entity. */
const RAZORPAY_PAID_EVENTS = new Set(['payment.captured', 'order.paid']);

/**
 * The Razorpay webhook secret for a restaurant doc: the encrypted field, falling
 * back to the legacy plaintext one. Never logged or returned. A decrypt failure
 * (wrong key / corrupt value) yields null so the webhook answers 400 rather than throwing.
 */
function resolveRazorpayWebhookSecret(restaurant) {
  const rz = restaurant?.paymentConfig?.razorpay;
  if (rz?.webhookSecretEncrypted) {
    try {
      return decryptSecret(rz.webhookSecretEncrypted);
    } catch (_) {
      return null;
    }
  }
  return rz?.webhookSecret || null;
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
        .select('paymentConfig.razorpay.webhookSecretEncrypted paymentConfig.razorpay.webhookSecret')
        .lean();
      const webhookSecret = resolveRazorpayWebhookSecret(restaurant);
      if (!signature || !webhookSecret) {
        return res.status(400).json({ error: 'Missing signature or webhook secret' });
      }
      const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
      const sigBuf = Buffer.from(String(signature), 'utf8');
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

    if (gateway === 'razorpay') {
      // Razorpay retries non-2xx, so anything we do not act on is a 200.
      if (!RAZORPAY_PAID_EVENTS.has(payload?.event)) return res.json({ status: 'ignored' });

      // payment.captured and order.paid both carry payload.payment.entity; order.paid
      // also carries payload.order.entity, which is the fallback for the order id.
      const entity = payload.payload?.payment?.entity;
      if (!entity) return res.json({ status: 'ignored' });

      const gatewayOrderId = entity.order_id || payload.payload?.order?.entity?.id;
      const gatewayPaymentId = entity.id;
      if (!gatewayOrderId) return res.json({ status: 'ignored' });

      if (gatewayPaymentId && alreadyProcessed(gatewayPaymentId)) {
        return res.json({ status: 'ok' });
      }

      // The in-memory set above is only a fast path (per-process, capped). The real
      // idempotency guard is the atomic claim inside settleOrderPayment/settleSessionPayment.
      //
      // The claim also requires the paid amount and currency to equal what we asked the
      // gateway to collect, so a payment for a different amount can never settle a bill.
      const amount = entity.amount;
      const currency = entity.currency || 'INR';
      // Customer-fee-bearer accounts: entity.amount may include the convenience fee. Accept any
      // of: the amount itself, amount minus fee, or the order's own amount (order.paid).
      const amountCandidates = [...new Set([
        amount,
        Number.isInteger(entity.fee) ? amount - entity.fee : undefined,
        payload.payload?.order?.entity?.amount,
      ].filter((n) => Number.isInteger(n)))];
      const amountIsValid = amountCandidates.length > 0;
      const currencyFilter = currency === 'INR' ? { $in: ['INR', null] } : currency;
      const paidSet = razorpayPaidSet(gatewayPaymentId);

      const orderResult = amountIsValid
        ? await settleOrderPayment(
            restaurantId,
            { 'payment.gatewayOrderId': gatewayOrderId, 'payment.amount': { $in: amountCandidates }, 'payment.currency': currencyFilter },
            paidSet,
            req.app.get('io')
          )
        : { claimed: false };

      let handled = orderResult.claimed;
      if (!handled) {
        // Why no claim? Already paid (duplicate), amount/currency mismatch, or not ours.
        const existing = await Order.findOne({ restaurantId, 'payment.gatewayOrderId': gatewayOrderId })
          .select('_id status payment.status payment.amount payment.currency payment.gatewayPaymentId').lean();
        if (existing) {
          if (existing.payment?.status === 'paid') {
            handled = true;
            if (gatewayPaymentId && existing.payment?.gatewayPaymentId !== gatewayPaymentId) {
              // Settled some other way first (cash at the counter after a give-up, or a
              // second capture): this Razorpay payment is money we took twice.
              console.error(
                `[webhook] Razorpay payment on an order ALREADY PAID another way — refund needed: restaurant=${restaurantId} ` +
                `order=${existing._id} gatewayOrder=${gatewayOrderId} payment=${gatewayPaymentId} recorded=${existing.payment?.gatewayPaymentId || 'none'}`
              );
            }
          } else {
            console.error(
              `[webhook] Razorpay amount/currency MISMATCH, order NOT marked paid: restaurant=${restaurantId} order=${existing._id} ` +
              `gatewayOrder=${gatewayOrderId} payment=${gatewayPaymentId} expected=${existing.payment?.amount} ${existing.payment?.currency || 'INR'} ` +
              `got=${amount} ${currency}`
            );
            return res.json({ status: 'ignored', reason: 'amount_mismatch' });
          }
        } else {
          const sessionResult = amountIsValid && currency === 'INR'
            ? await settleSessionPayment(
                restaurantId,
                { 'payment.gatewayOrderId': gatewayOrderId, 'payment.amount': { $in: amountCandidates } },
                paidSet
              )
            : { claimed: false };
          if (sessionResult.claimed) {
            handled = true;
          } else {
            const ex = await TableSession.findOne({ restaurantId, 'payment.gatewayOrderId': gatewayOrderId })
              .select('_id payment.status payment.amount').lean();
            if (ex && ex.payment?.status !== 'paid') {
              console.error(
                `[webhook] Razorpay amount/currency MISMATCH, session NOT marked paid: restaurant=${restaurantId} session=${ex._id} ` +
                `gatewayOrder=${gatewayOrderId} payment=${gatewayPaymentId} expected=${ex.payment?.amount} INR got=${amount} ${currency}`
              );
              return res.json({ status: 'ignored', reason: 'amount_mismatch' });
            }
            if (!ex) {
              console.error(`[webhook] Razorpay paid event matches no order/session (old gateway order?): restaurant=${restaurantId} gatewayOrder=${gatewayOrderId} payment=${gatewayPaymentId}`);
            }
            handled = true;
          }
        }
      }
      if (handled && gatewayPaymentId) markProcessed(gatewayPaymentId);
    }

    // Always return 200 to acknowledge the webhook
    res.json({ status: 'ok' });
  } catch (err) {
    // 500, not 200: the DB claim is the idempotency guard, so a gateway retry is safe and is
    // exactly what recovers a delivery that failed before it was recorded.
    console.error('[webhook] Payment webhook error:', err);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
}
