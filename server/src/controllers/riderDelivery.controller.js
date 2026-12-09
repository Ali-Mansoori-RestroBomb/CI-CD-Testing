import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { scheduleBrainCustomerMemoryUpdate } from '../services/customerMemory.service.js';
import { dispatchDeliveryOrder } from '../services/deliveryDispatch.service.js';
import { saveRiderPushSubscription } from '../services/push.service.js';
import { emitToBoards } from '../sockets/rooms.js';

export async function listMyDeliveries(req, res, next) {
  try {
    const { restaurantId, riderId } = req.user;
    const orders = await Order.find({
      restaurantId,
      'delivery.riderId': riderId,
      // 'ready' included so a rider can see a run BEFORE they pick it up — assignment
      // no longer dispatches, so without this an assigned order would be invisible.
      status: { $in: ['ready', 'out_for_delivery', 'delivered'] },
    })
      .sort({ updatedAt: -1 })
      .select(
        'orderNumber tokenNumber status delivery items subtotal total deliveryCharge createdAt estimatedTime readyAt customerName customerPhone'
      )
      .lean();
    let restaurantName = null;
    if (orders.length > 0) {
      const r = await Restaurant.findById(restaurantId).select('name').lean();
      restaurantName = r?.name ?? null;
    }
    res.json({
      orders,
      restaurantName,
    });
  } catch (err) {
    next(err);
  }
}

export async function getDeliveryDetail(req, res, next) {
  try {
    const { restaurantId, riderId } = req.user;
    const { orderId } = req.params;
    const order = await Order.findOne({
      _id: orderId,
      restaurantId,
      'delivery.riderId': riderId,
      // 'ready' included so a rider can see a run BEFORE they pick it up — assignment
      // no longer dispatches, so without this an assigned order would be invisible.
      status: { $in: ['ready', 'out_for_delivery', 'delivered'] },
    })
      .lean();
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('name').lean();
    res.json({
      ...order,
      restaurantName: restaurant?.name ?? null,
    });
  } catch (err) {
    next(err);
  }
}

/** Register this device for delivery alerts. */
export async function saveRiderPush(req, res, next) {
  try {
    const { restaurantId, riderId } = req.user;
    const subscription = req.body?.subscription || req.body;
    await saveRiderPushSubscription(restaurantId, riderId, subscription);
    res.status(201).json({ ok: true });
  } catch (err) {
    if (/Invalid subscription/.test(err.message)) {
      return res.status(400).json({ error: 'Invalid subscription' });
    }
    next(err);
  }
}

/** VAPID public key — the Fleet app has no build-time env of its own. */
export async function getRiderPushConfig(_req, res) {
  res.json({ vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '' });
}

/**
 * Rider confirms the food is in hand and they are leaving. This is what flips the
 * order to out_for_delivery — assignment alone no longer does. Only the assigned
 * rider, and only once the kitchen has marked it ready.
 */
export async function riderPickup(req, res, next) {
  try {
    const { restaurantId, riderId } = req.user;
    const { orderId } = req.params;
    const order = await Order.findOne({
      _id: orderId,
      restaurantId,
      'delivery.riderId': riderId,
    });
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const result = await dispatchDeliveryOrder(order, { by: 'rider', userId: riderId, req });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error, ...(result.code && { code: result.code }) });
    }
    res.json(result.order);
  } catch (err) {
    next(err);
  }
}

export async function markDelivered(req, res, next) {
  try {
    const { restaurantId, riderId } = req.user;
    const { orderId } = req.params;
    const { status } = req.body;
    if (status !== 'delivered') {
      return res.status(400).json({ error: 'Only status "delivered" is allowed' });
    }
    const order = await Order.findOne({
      _id: orderId,
      restaurantId,
      'delivery.riderId': riderId,
      status: 'out_for_delivery',
    });
    if (!order) {
      return res.status(404).json({ error: 'Order not found or already delivered' });
    }
    order.status = 'delivered';
    order.delivery = order.delivery || {};
    order.delivery.deliveredAt = new Date();
    if (order.delivery.pickedUpAt) {
      order.delivery.actualDeliveryMinutes = Math.round(
        (order.delivery.deliveredAt - order.delivery.pickedUpAt) / 60000
      );
    }
    await order.save();

    scheduleBrainCustomerMemoryUpdate(restaurantId, order);

    const io = req.app.get('io');
    if (io) {
      const payload = order.toObject();
      emitToBoards(io, restaurantId, 'order:updated', payload);
      io.of('/customer').to(`order:${orderId}`).emit('order:updated', payload);
    }

    res.json(order);
  } catch (err) {
    next(err);
  }
}
