import Table from '../models/Table.js';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { generateTableToken, getQrUrlForToken } from '../services/qr.service.js';
import { printOrderReceipt, PRINT_RESTAURANT_FIELDS } from '../services/printer.service.js';
import { printOrderKOT } from '../services/kot.service.js';
import { sendPushForNewOrder } from '../services/push.service.js';
import { slugify, ensureUniqueSlug } from '../utils/slug.js';
import { getTableLimit, hasPlanFeature } from '../config/plans.js';
import { restoreOrderStock } from './orderApproval.controller.js';
import { emitToBoards } from '../sockets/rooms.js';

async function getRestaurantWithSlug(restaurantId, select = 'name slug') {
  const restaurant = await Restaurant.findById(restaurantId).select(select).lean();
  if (!restaurant) return null;
  let slug = restaurant.slug;
  if (!slug || !String(slug).trim()) {
    const baseSlug = slugify(restaurant.name || 'restaurant') || 'restaurant';
    slug = await ensureUniqueSlug(baseSlug, restaurantId);
    await Restaurant.updateOne({ _id: restaurantId }, { $set: { slug } });
  }
  return { ...restaurant, slug };
}

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/** Create a room (table with tableType: 'room'). Owner/manager + plan gate. */
export async function createRoom(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableNumber, label, capacity, floorOrWing } = req.body;
    if (!tableNumber || !Number.isInteger(Number(tableNumber)) || Number(tableNumber) < 1) {
      return res.status(400).json({ error: 'tableNumber (positive integer) required' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('plan settings slug').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (!hasPlanFeature(restaurant, 'roomService')) {
      return res.status(403).json({ error: 'Room service is available on Growth plan and above' });
    }
    const tableLimit = getTableLimit(restaurant);
    if (tableLimit != null) {
      const currentCount = await Table.countDocuments({ restaurantId });
      if (currentCount >= tableLimit) {
        return res.status(403).json({
          error: `Plan limited to ${tableLimit} tables. You have ${currentCount}. Upgrade to add more.`,
        });
      }
    }
    const existing = await Table.findOne({ restaurantId, tableNumber });
    if (existing) {
      return res.status(409).json({ error: 'Table number already exists' });
    }
    const restaurantWithSlug = await getRestaurantWithSlug(restaurantId, 'slug');
    const cap = capacity != null ? Math.max(1, Math.min(99, Number(capacity) || 4)) : 4;
    // qrToken at insert time — inserting a null qrToken trips the global non-sparse
    // unique index when two table/room creates overlap (E11000 dup { qrToken: null }).
    const token = generateTableToken();
    const qrUrl = getQrUrlForToken(restaurantId, token, restaurantWithSlug?.slug);
    const table = await Table.create({
      restaurantId,
      tableNumber: Number(tableNumber),
      label: label || undefined,
      capacity: cap,
      tableType: 'room',
      floorOrWing: floorOrWing ? String(floorOrWing).trim().slice(0, 100) : undefined,
      qrToken: token,
      qrUrl,
    });
    res.status(201).json(table);
  } catch (err) {
    next(err);
  }
}

/** List all rooms for the restaurant. Captain+ */
export async function listRooms(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const rooms = await Table.find({ restaurantId, tableType: 'room', isActive: true })
      .sort({ tableNumber: 1 })
      .lean();
    res.json(rooms);
  } catch (err) {
    next(err);
  }
}

/** Pending approval queue for room orders. Captain+ */
export async function getPendingQueue(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const orders = await Order.find({ restaurantId, status: 'pending_approval' })
      .sort({ createdAt: 1 })
      .populate('tableId', 'tableNumber label floorOrWing')
      .lean();
    res.json(orders);
  } catch (err) {
    next(err);
  }
}

/** Approve a room order: set received, emit order:new to kitchen, order:updated to customer, print receipt. */
export async function approveOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const { captainNote } = req.body || {};
    const staffId = req.user?.id;
    const order = await Order.findOneAndUpdate(
      { _id: orderId, restaurantId, status: 'pending_approval' },
      {
        $set: {
          status: 'received',
          captainNote: captainNote ? String(captainNote).trim().slice(0, 500) : undefined,
          captainActedBy: staffId,
          captainActedAt: new Date(),
        },
      },
      { new: true }
    );
    if (!order) {
      return res.status(404).json({ error: 'Order not found or already processed' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select(PRINT_RESTAURANT_FIELDS).lean();
    const io = req.app.get('io');
    if (io) {
      const payload = order.toObject();
      emitToBoards(io, restaurantId, 'order:new', payload);
      io.of('/customer').to(`order:${orderId}`).emit('order:updated', payload);
    }
    sendPushForNewOrder(restaurantId, order).catch((err) => console.error('[push] New-order notification failed:', err.message));
    await printOrderReceipt(order, restaurant);
    await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    res.json(order);
  } catch (err) {
    next(err);
  }
}

/** Reject a room order: set rejected, captainNote; emit order:updated to customer only. */
export async function rejectOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const { captainNote } = req.body || {};
    if (!captainNote || !String(captainNote).trim()) {
      return res.status(400).json({ error: 'captainNote (reason) required for rejection' });
    }
    const staffId = req.user?.id;
    const order = await Order.findOneAndUpdate(
      { _id: orderId, restaurantId, status: 'pending_approval' },
      {
        $set: {
          status: 'rejected',
          captainNote: String(captainNote).trim().slice(0, 500),
          captainActedBy: staffId,
          captainActedAt: new Date(),
        },
      },
      { new: true }
    );
    if (!order) {
      return res.status(404).json({ error: 'Order not found or already processed' });
    }
    // Restore stock reserved at order-creation time (fixes latent stock-drop bug)
    await restoreOrderStock(order, restaurantId, { performedBy: staffId });
    const io = req.app.get('io');
    if (io) {
      const payload = order.toObject();
      io.of('/customer').to(`order:${orderId}`).emit('order:updated', payload);
    }
    res.json(order);
  } catch (err) {
    next(err);
  }
}
