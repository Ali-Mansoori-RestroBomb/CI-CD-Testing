import Order from '../models/Order.js';
import Table from '../models/Table.js';
import TableSession from '../models/TableSession.js';
import WaitlistEntry from '../models/WaitlistEntry.js';
import MergedTable from '../models/MergedTable.js';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import Offer from '../models/Offer.js';
import Rider from '../models/Rider.js';
import Customer from '../models/Customer.js';
import { calculateETA } from '../services/eta.service.js';
import { printOrderReceipt } from '../services/printer.service.js';
import { sendPushForOrder } from '../services/push.service.js';
import { hasPlanFeature } from '../config/plans.js';
import { getCurrentSlotIds, isItemAvailableInSlot } from '../utils/serviceSlots.js';

const VALID_STATUSES = [
  'payment_pending',
  'received',
  'preparing',
  'ready',
  'served',
  'out_for_delivery',
  'delivered',
  'cancelled',
];

const MAX_ITEMS = 30;
const MAX_QTY = 20;
const ORDER_RATE_WINDOW_MS = 60 * 1000;
const ORDER_RATE_MAX = 3;
/** In-memory rate limit: key (restaurantId or restaurantId:tableId) -> timestamps in current window */
const orderRateLimit = new Map();

function checkOrderRateLimit(key) {
  const now = Date.now();
  const cutoff = now - ORDER_RATE_WINDOW_MS;
  let timestamps = orderRateLimit.get(key) || [];
  timestamps = timestamps.filter((t) => t > cutoff);
  if (timestamps.length >= ORDER_RATE_MAX) return false;
  timestamps.push(now);
  orderRateLimit.set(key, timestamps);
  return true;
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

export async function createOrder(req, res, next) {
  try {
    const {
      restaurantId,
      tableId,
      tableToken,
      orderType = 'dine_in',
      items,
      customerId: customerIdBody,
      customerName,
      customerPhone,
      delivery: deliveryPayload,
      moodSelected,
      paymentMethod: paymentMethodBody,
      offerCode,
      offerId,
    } = req.body;

    if (!restaurantId || !items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'restaurantId and items (array) required' });
    }
    if (items.length > MAX_ITEMS) {
      return res.status(400).json({ error: `Maximum ${MAX_ITEMS} items per order` });
    }
    for (const line of items) {
      const q = Number(line.quantity);
      if (!Number.isInteger(q) || q < 1 || q > MAX_QTY) {
        return res.status(400).json({ error: `Each item quantity must be between 1 and ${MAX_QTY}` });
      }
    }

    const isDelivery = orderType === 'delivery';
    let table = null;
    if (!isDelivery) {
      if (tableId) {
        table = await Table.findOne({ _id: tableId, restaurantId, isActive: true });
      } else if (tableToken) {
        table = await Table.findOne({ qrToken: tableToken, restaurantId, isActive: true });
      }
      if (!table) {
        return res.status(400).json({ error: 'Valid tableId or tableToken required' });
      }
      const rateKey = `${restaurantId}:${table._id.toString()}`;
      if (!checkOrderRateLimit(rateKey)) {
        return res.status(429).json({ error: 'Too many orders from this table. Please try again in a minute.' });
      }
    } else {
      if (!deliveryPayload?.address?.trim()) {
        return res.status(400).json({ error: 'Delivery address required for delivery orders' });
      }
      const restaurant = await Restaurant.findById(restaurantId).select('settings plan.tier').lean();
      if (!restaurant?.settings?.deliveryEnabled) {
        return res.status(400).json({ error: 'Delivery not enabled for this restaurant' });
      }
      if (!hasPlanFeature(restaurant, 'delivery')) {
        return res.status(403).json({ error: 'Delivery is available on Growth plan and above' });
      }
      if (!checkOrderRateLimit(restaurantId)) {
        return res.status(429).json({
          error: 'Too many delivery orders for this restaurant. Please try again in a minute.',
        });
      }
    }

    const menuItemIds = items.map((i) => i.menuItemId).filter(Boolean);
    const [restaurantForSlot, menuItems] = await Promise.all([
      Restaurant.findById(restaurantId).select('settings.timezone settings.serviceSlots').lean(),
      MenuItem.find({
        _id: { $in: menuItemIds },
        restaurantId,
        isAvailable: true,
      }).lean(),
    ]);
    const menuMap = new Map(menuItems.map((m) => [m._id.toString(), m]));
    const currentSlotIds = getCurrentSlotIds(restaurantForSlot || {});

    const orderItems = [];
    let subtotal = 0;
    const prepTimes = [];
    for (const line of items) {
      const isServiceItem = !line.menuItemId && line.name && String(line.name).trim();
      if (isServiceItem) {
        const name = String(line.name).trim().slice(0, 120);
        const qty = Math.max(1, Math.min(99, Number(line.quantity) || 1));
        const price = line.price != null && !Number.isNaN(Number(line.price)) ? Number(line.price) : 0;
        orderItems.push({
          menuItemId: null,
          name,
          price,
          quantity: qty,
          instructions: (line.instructions && String(line.instructions).trim().slice(0, 200)) || 'Please serve',
        });
        subtotal += price * qty;
        prepTimes.push({ prepTime: 0 });
        continue;
      }
      const menuItem = menuMap.get(line.menuItemId?.toString());
      if (!menuItem || !line.quantity || line.quantity < 1) continue;
      if (currentSlotIds.length > 0 && !currentSlotIds.some((sid) => isItemAvailableInSlot(menuItem, sid))) {
        return res.status(400).json({
          error: 'One or more items are not available in the current service slot. Please check the menu.',
        });
      }
      const qty = Number(line.quantity);
      let price = menuItem.price;
      const sentPrice = line.price != null ? Number(line.price) : null;
      if (sentPrice !== null && !Number.isNaN(sentPrice)) {
        const validPrices = [menuItem.price];
        if (menuItem.priceVariants?.length) {
          menuItem.priceVariants.forEach((v) => validPrices.push(v.price));
        }
        if (validPrices.includes(sentPrice)) {
          price = sentPrice;
        }
      }
      orderItems.push({
        menuItemId: menuItem._id,
        name: menuItem.name,
        price,
        quantity: qty,
        instructions: line.instructions ? String(line.instructions).slice(0, 200) : undefined,
      });
      subtotal += price * qty;
      prepTimes.push({ prepTime: menuItem.prepTime ?? 10 });
    }

    if (orderItems.length === 0) {
      return res.status(400).json({ error: 'No valid items' });
    }

    const restaurant = await Restaurant.findById(restaurantId).select('settings name paymentConfig plan').lean();
    const settings = restaurant?.settings || {};
    if (!isDelivery && table && settings.requireTableOccupancy === true && table.orderingEnabled !== true) {
      return res.status(403).json({
        error: 'TABLE_NOT_OCCUPIED',
        message: 'This table is not currently in use. Please ask a staff member to activate ordering for you.',
      });
    }
    if (!isDelivery && table?.tableType === 'room') {
      if (!hasPlanFeature(restaurant, 'roomService')) {
        return res.status(403).json({ error: 'Room service is available on Growth plan and above' });
      }
      if (!restaurant?.settings?.roomServiceEnabled) {
        return res.status(403).json({ error: 'Room service is not enabled for this restaurant' });
      }
      const pendingForRoom = await Order.findOne({
        restaurantId,
        tableId: table._id,
        status: 'pending_approval',
      });
      if (pendingForRoom) {
        return res.status(409).json({
          error: 'ORDER_PENDING_APPROVAL',
          message: 'You already have an order awaiting approval. Please wait for the captain to confirm.',
        });
      }
    }
    let discountAmount = 0;
    let appliedOffer = undefined;
    if (offerId || (offerCode && String(offerCode).trim())) {
      const now = new Date();
      const offerQuery = { restaurantId, isActive: true, startAt: { $lte: now }, endAt: { $gte: now } };
      if (offerId) offerQuery._id = offerId;
      else offerQuery.code = String(offerCode).trim();
      const offer = await Offer.findOne(offerQuery).lean();
      if (!offer) {
        return res.status(400).json({ error: 'Invalid or expired offer code' });
      }
      let applicableSubtotal = subtotal;
      if (Array.isArray(offer.itemIds) && offer.itemIds.length > 0) {
        const idSet = new Set(offer.itemIds.map((id) => id.toString()));
        applicableSubtotal = orderItems
          .filter((i) => i.menuItemId && idSet.has(i.menuItemId.toString()))
          .reduce((sum, i) => sum + i.price * i.quantity, 0);
      }
      const minOrder = Number(offer.minOrderAmount) || 0;
      if (applicableSubtotal < minOrder) {
        return res.status(400).json({
          error: minOrder ? `This offer requires a minimum order of ₹${minOrder}` : 'Offer not applicable to this order',
        });
      }
      if (offer.type === 'percentage') {
        discountAmount = Math.round((applicableSubtotal * Math.min(100, Math.max(0, offer.value))) / 100);
      } else {
        discountAmount = Math.min(offer.value, applicableSubtotal);
      }
      discountAmount = Math.min(discountAmount, subtotal);
      appliedOffer = {
        offerId: offer._id,
        code: offer.code || undefined,
        label: offer.label,
        discountAmount,
      };
    }

    const subtotalAfterDiscount = subtotal - discountAmount;

    let deliveryCharge = 0;
    if (isDelivery) {
      deliveryCharge = Number(settings.deliveryCharge) || 0;
      const minOrderValue = Number(settings.minOrderValue) || 0;
      if (subtotalAfterDiscount < minOrderValue) {
        return res.status(400).json({
          error: `Minimum order value is ₹${minOrderValue}`,
        });
      }
    }

    const estimatedTime = await calculateETA(restaurantId, prepTimes);

    let customerId = null;
    let customerNameFinal = customerName ? String(customerName).trim().slice(0, 100) : undefined;
    let customerPhoneFinal = customerPhone ? String(customerPhone).trim().slice(0, 20) : undefined;
    if (customerIdBody) {
      const customer = await Customer.findOne({
        _id: customerIdBody,
        restaurantId,
      }).lean();
      if (customer) {
        customerId = customer._id;
        if (!customerNameFinal && customer.name) customerNameFinal = customer.name;
        if (!customerPhoneFinal && customer.phone) customerPhoneFinal = customer.phone;
      }
    }

    let sessionId = null;
    if (!isDelivery && table) {
      let session = await TableSession.findOne({
        restaurantId,
        tableId: table._id,
        endedAt: null,
      });
      if (!session) {
        session = await TableSession.create({
          restaurantId,
          tableId: table._id,
          startedAt: new Date(),
        });
      }
      sessionId = session._id;
    }

    // Determine payment method and whether pre-pay is required
    const validPaymentMethods = ['cash', 'razorpay', 'cashfree', 'phonepe', 'paytm', 'manual'];
    const paymentMethod = validPaymentMethods.includes(paymentMethodBody) ? paymentMethodBody : 'cash';
    const isOnlinePayment = paymentMethod !== 'cash' && paymentMethod !== 'manual';

    // Check if this order needs pre-payment (deferred kitchen notification)
    const paymentConfig = restaurant?.paymentConfig || {};
    const dineInMode = paymentConfig.dineInPaymentMode || 'post_pay';
    const needsPrePay = isOnlinePayment && (
      isDelivery ||
      dineInMode === 'pre_pay' ||
      (dineInMode === 'both' && paymentMethodBody && paymentMethodBody !== 'cash')
    );

    const isRoomOrder = !isDelivery && table?.tableType === 'room';
    const total = subtotalAfterDiscount + deliveryCharge;
    const orderData = {
      restaurantId,
      orderType: isDelivery ? 'delivery' : 'dine_in',
      tableId: table?._id,
      tableNumber: table?.tableNumber,
      sessionId,
      customerId: customerId || undefined,
      customerName: customerNameFinal,
      customerPhone: customerPhoneFinal,
      items: orderItems,
      subtotal,
      deliveryCharge,
      total,
      ...(appliedOffer && { appliedOffer }),
      status: isRoomOrder ? 'pending_approval' : (needsPrePay ? 'payment_pending' : 'received'),
      tableType: isRoomOrder ? 'room' : 'dine_in',
      estimatedTime,
      moodSelected: moodSelected ? String(moodSelected).trim().slice(0, 100) : undefined,
      payment: {
        method: paymentMethod,
        status: paymentMethod === 'cash' ? 'pending' : 'pending',
        amount: Math.round(total * 100), // paise
        currency: settings.currency || 'INR',
      },
    };
    if (isDelivery && deliveryPayload) {
      orderData.delivery = {
        address: String(deliveryPayload.address).trim().slice(0, 300),
        landmark: deliveryPayload.landmark ? String(deliveryPayload.landmark).trim().slice(0, 100) : undefined,
        phone: deliveryPayload.phone ? String(deliveryPayload.phone).trim().slice(0, 20) : undefined,
      };
    }
    const order = new Order(orderData);
    await order.save();

    if (order.customerId) {
      await Customer.updateOne(
        { _id: order.customerId },
        {
          $set: { lastOrderAt: order.createdAt, lastOrderId: order._id },
          $inc: { orderCount: 1 },
        }
      );
    }

    // Room orders: notify captain queue only; no kitchen, no print until approved
    const io = req.app.get('io');
    if (order.status === 'pending_approval') {
      if (io) {
        io.to(`restaurant:${restaurantId}`).emit('room:order_pending', order.toObject());
      }
    } else if (!needsPrePay) {
      if (io) {
        io.to(`restaurant:${restaurantId}`).emit('order:new', order.toObject());
      }
      await printOrderReceipt(order, restaurant?.name || 'Restaurant');
    }

    res.status(201).json(order);
  } catch (err) {
    next(err);
  }
}

/** Staff-only: create dine-in order for a table; starts session if none. */
export async function createManualOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId, items } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items (array) required' });
    }

    const table = await Table.findOne({ _id: tableId, restaurantId, isActive: true });
    if (!table) {
      return res.status(400).json({ error: 'Valid tableId required' });
    }

    const menuItemIds = items.map((i) => i.menuItemId).filter(Boolean);
    const [restaurantForSlot, menuItems] = await Promise.all([
      Restaurant.findById(restaurantId).select('settings.timezone settings.serviceSlots').lean(),
      MenuItem.find({
        _id: { $in: menuItemIds },
        restaurantId,
        isAvailable: true,
      }).lean(),
    ]);
    const menuMap = new Map(menuItems.map((m) => [m._id.toString(), m]));
    const currentSlotIds = getCurrentSlotIds(restaurantForSlot || {});

    const orderItems = [];
    let subtotal = 0;
    const prepTimes = [];
    for (const line of items) {
      const menuItem = menuMap.get(line.menuItemId?.toString());
      if (!menuItem || !line.quantity || line.quantity < 1) continue;
      if (currentSlotIds.length > 0 && !currentSlotIds.some((sid) => isItemAvailableInSlot(menuItem, sid))) {
        return res.status(400).json({
          error: 'One or more items are not available in the current service slot. Please check the menu.',
        });
      }
      const qty = Number(line.quantity);
      let price = menuItem.price;
      const sentPrice = line.price != null ? Number(line.price) : null;
      if (sentPrice !== null && !Number.isNaN(sentPrice)) {
        const validPrices = [menuItem.price];
        if (menuItem.priceVariants?.length) {
          menuItem.priceVariants.forEach((v) => validPrices.push(v.price));
        }
        if (validPrices.includes(sentPrice)) {
          price = sentPrice;
        }
      }
      orderItems.push({
        menuItemId: menuItem._id,
        name: menuItem.name,
        price,
        quantity: qty,
        instructions: line.instructions ? String(line.instructions).slice(0, 200) : undefined,
      });
      subtotal += price * qty;
      prepTimes.push({ prepTime: menuItem.prepTime ?? 10 });
    }

    if (orderItems.length === 0) {
      return res.status(400).json({ error: 'No valid items' });
    }

    const restaurant = await Restaurant.findById(restaurantId).select('settings name').lean();
    let session = await TableSession.findOne({
      restaurantId,
      tableId: table._id,
      endedAt: null,
    });
    if (!session) {
      session = await TableSession.create({
        restaurantId,
        tableId: table._id,
        startedAt: new Date(),
      });
    }

    const estimatedTime = await calculateETA(restaurantId, prepTimes);
    const orderData = {
      restaurantId,
      orderType: 'dine_in',
      tableId: table._id,
      tableNumber: table.tableNumber,
      sessionId: session._id,
      items: orderItems,
      subtotal,
      deliveryCharge: 0,
      total: subtotal,
      status: 'received',
      estimatedTime,
    };
    const order = new Order(orderData);
    await order.save();

    const io = req.app.get('io');
    if (io) {
      io.to(`restaurant:${restaurantId}`).emit('order:new', order.toObject());
    }

    await printOrderReceipt(order, restaurant?.name || 'Restaurant');

    res.status(201).json(order);
  } catch (err) {
    next(err);
  }
}

const DEFAULT_ETA_MIN = 15;
const GUEST_WAITING_URGENT_MIN = 20;
const SIMPLE_ORDER_MAX_ITEMS = 2;

function getExpectedReadyAt(order) {
  const created = new Date(order.createdAt).getTime();
  const etaMin = order.estimatedTime != null ? Number(order.estimatedTime) : DEFAULT_ETA_MIN;
  return created + etaMin * 60 * 1000;
}

function enrichOrderForKitchen(order) {
  const now = Date.now();
  const created = new Date(order.createdAt).getTime();
  const guestWaitingMinutes = Math.floor((now - created) / 60000);
  const readyAt = getExpectedReadyAt(order);
  const minutesRemaining = Math.floor((readyAt - now) / 60000);
  const isOverdue = minutesRemaining <= 0 && order.status !== 'ready' && order.status !== 'served' && order.status !== 'delivered';
  const isHigh = isOverdue || (order.orderType === 'dine_in' && guestWaitingMinutes >= GUEST_WAITING_URGENT_MIN);
  const isMedium = !isHigh && (guestWaitingMinutes >= 10 || minutesRemaining <= 5);
  const priorityLabel = isHigh ? 'High' : isMedium ? 'Medium' : 'Low';
  const itemCount = (order.items || []).length;
  const isSimpleOrder = itemCount <= SIMPLE_ORDER_MAX_ITEMS;
  return {
    ...order,
    guestWaitingMinutes: order.orderType === 'dine_in' ? guestWaitingMinutes : undefined,
    priorityLabel,
    isSimpleOrder,
  };
}

function sortOrdersByKitchenPriority(orders) {
  const now = Date.now();
  return [...orders].sort((a, b) => {
    const readyA = getExpectedReadyAt(a);
    const readyB = getExpectedReadyAt(b);
    const overdueA = readyA <= now && a.status !== 'ready' && a.status !== 'served' && a.status !== 'delivered' ? 1 : 0;
    const overdueB = readyB <= now && b.status !== 'ready' && b.status !== 'served' && b.status !== 'delivered' ? 1 : 0;
    if (overdueB !== overdueA) return overdueA - overdueB;
    if (readyA !== readyB) return readyA - readyB;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
}

export async function listOrders(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { status, limit = 50, view, tableType } = req.query;
    const filter = { restaurantId };
    if (status) {
      const statuses = status.split(',').map((s) => s.trim()).filter(Boolean);
      if (statuses.length) filter.status = { $in: statuses };
    }
    if (view === 'kitchen') {
      filter.status = filter.status
        ? { ...filter.status, $nin: ['pending_approval', 'rejected'] }
        : { $nin: ['pending_approval', 'rejected'] };
    }
    if (tableType === 'room') filter.tableType = 'room';
    let orders = await Order.find(filter)
      .sort({ createdAt: -1 })
      .limit(Math.min(Number(limit) || 50, 100))
      .lean();
    if (view === 'kitchen' && orders.length > 0) {
      orders = sortOrdersByKitchenPriority(orders);
      orders = orders.map(enrichOrderForKitchen);
    }
    res.json(orders);
  } catch (err) {
    next(err);
  }
}

const ACTIVE_STATUSES = ['received', 'preparing', 'ready'];

const DEFAULT_AVG_DINING_MINUTES = 45;
const DEFAULT_TURNOVER_BUFFER_MINUTES = 5;
const BILL_TO_FREE_MINUTES = 10;
const LEARNED_DINING_MIN_SESSIONS = 10;
const LEARNED_DINING_OUTLIER_MIN = 5;
const LEARNED_DINING_OUTLIER_MAX = 180;

/** Returns learned average dining duration in minutes from closed sessions (last 30 days), or null if insufficient data. */
export async function getLearnedAvgDiningMinutes(restaurantId) {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const sessions = await TableSession.find({
    restaurantId,
    endedAt: { $exists: true, $ne: null },
    startedAt: { $gte: cutoff },
  })
    .select('startedAt endedAt')
    .lean();
  const durations = sessions
    .map((s) => (new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 60000)
    .filter((m) => m >= LEARNED_DINING_OUTLIER_MIN && m <= LEARNED_DINING_OUTLIER_MAX);
  if (durations.length < LEARNED_DINING_MIN_SESSIONS) return null;
  return Math.round(durations.reduce((a, b) => a + b, 0) / durations.length);
}

export function computeWaitEstimates(openSessions, waitlistEntries, avgDiningMin, turnoverBufferMin) {
  const now = Date.now();
  const avgMs = avgDiningMin * 60 * 1000;
  const cycleMinutes = avgDiningMin + turnoverBufferMin;

  const expectedFreeAtList = openSessions
    .map((s) => ({
      ...s,
      expectedFreeAt:
        typeof s.expectedFreeAt === 'number'
          ? s.expectedFreeAt
          : (s.startedAt.getTime ? s.startedAt.getTime() : new Date(s.startedAt).getTime()) + avgMs,
    }))
    .sort((a, b) => a.expectedFreeAt - b.expectedFreeAt);

  const numOccupied = expectedFreeAtList.length;
  return waitlistEntries.map((entry, k) => {
    let estimatedFreeAtMs;
    if (numOccupied === 0) {
      estimatedFreeAtMs = now;
    } else if (k < numOccupied) {
      estimatedFreeAtMs = expectedFreeAtList[k].expectedFreeAt;
    } else {
      const base = expectedFreeAtList[k % numOccupied].expectedFreeAt;
      const cycles = Math.floor(k / numOccupied);
      estimatedFreeAtMs = base + cycleMinutes * 60 * 1000 * cycles;
    }
    const minutesUntilFree = Math.max(0, (estimatedFreeAtMs - now) / 60000);
    const estimatedWaitMinutes = Math.round(minutesUntilFree + turnoverBufferMin);
    return { ...entry, position: k + 1, estimatedWaitMinutes };
  });
}

export async function getActiveOrdersByTable(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const [restaurant, tables, openSessions, waitlistEntries, learnedAvgDining] = await Promise.all([
      Restaurant.findById(restaurantId).select('settings').lean(),
      Table.find({ restaurantId, isActive: true }).sort({ tableNumber: 1 }).select('_id tableNumber label capacity orderingEnabled tableType floorOrWing').lean(),
      TableSession.find({ restaurantId, endedAt: null }).select('tableId startedAt billRequestedAt payment').lean(),
      WaitlistEntry.find({ restaurantId, status: 'waiting' }).sort({ createdAt: 1 }).lean(),
      getLearnedAvgDiningMinutes(restaurantId),
    ]);
    const settings = restaurant?.settings || {};
    const avgDiningMin =
      learnedAvgDining != null
        ? learnedAvgDining
        : Number(settings.avgDiningDurationMinutes) || DEFAULT_AVG_DINING_MINUTES;
    const turnoverBufferMin = Number(settings.turnoverBufferMinutes) || DEFAULT_TURNOVER_BUFFER_MINUTES;

    const now = new Date();
    const nowMs = now.getTime();
    const avgMs = avgDiningMin * 60 * 1000;
    const billToFreeMs = BILL_TO_FREE_MINUTES * 60 * 1000;

    const openSessionsWithExpectedFreeAt = openSessions.map((s) => {
      const startedAtMs = s.startedAt?.getTime ? s.startedAt.getTime() : new Date(s.startedAt).getTime();
      let expectedFreeAtMs = startedAtMs + avgMs;
      if (s.billRequestedAt) {
        const billRequestedMs = s.billRequestedAt.getTime ? s.billRequestedAt.getTime() : new Date(s.billRequestedAt).getTime();
        expectedFreeAtMs = Math.min(expectedFreeAtMs, billRequestedMs + billToFreeMs);
      }
      return { ...s, expectedFreeAt: expectedFreeAtMs };
    });

    const sessionByTableId = new Map(openSessionsWithExpectedFreeAt.map((s) => [s.tableId.toString(), s]));

    const result = await Promise.all(
      tables.map(async (table) => {
        const openSession = sessionByTableId.get(table._id.toString());
        if (!openSession) {
          const pendingRoomOrder = table.tableType === 'room'
            ? await Order.findOne({
                restaurantId,
                tableId: table._id,
                status: 'pending_approval',
              }).select('_id orderNumber').lean()
            : null;
          return {
            tableId: table._id,
            tableNumber: table.tableNumber,
            label: table.label,
            capacity: table.capacity ?? 4,
            orderingEnabled: table.orderingEnabled !== false,
            tableType: table.tableType || 'dine_in',
            floorOrWing: table.floorOrWing,
            status: pendingRoomOrder ? 'pending_captain' : 'free',
            orderId: pendingRoomOrder?._id ?? null,
            orderNumber: pendingRoomOrder?.orderNumber ?? null,
            hasOpenSession: false,
          };
        }
        const activeOrder = await Order.findOne({
          restaurantId,
          tableId: table._id,
          sessionId: openSession._id,
          status: { $in: ACTIVE_STATUSES },
        })
          .sort({ createdAt: -1 })
          .select('_id orderNumber status')
          .lean();
        const latestOrder = await Order.findOne({
          restaurantId,
          tableId: table._id,
          sessionId: openSession._id,
        })
          .sort({ createdAt: -1 })
          .select('_id orderNumber status customerId')
          .lean();
        let status = activeOrder ? activeOrder.status : 'pending_bill';
        if (latestOrder?.status === 'pending_approval') status = 'pending_captain';
        const isRoom = table.tableType === 'room';
        const base = {
          tableId: table._id,
          tableNumber: table.tableNumber,
          label: table.label,
          capacity: table.capacity ?? 4,
          orderingEnabled: table.orderingEnabled !== false,
          tableType: table.tableType || 'dine_in',
          floorOrWing: table.floorOrWing,
          status,
          orderId: latestOrder?._id,
          orderNumber: latestOrder?.orderNumber,
          hasOpenSession: true,
          billRequested: !!openSession.billRequestedAt,
          ...(openSession.billRequestedAt && { billRequestedAt: openSession.billRequestedAt }),
          sessionPaymentStatus: openSession.payment?.status === 'paid' ? 'paid' : 'unpaid',
          _customerId: latestOrder?.customerId,
        };
        if (!isRoom) {
          const startedAt = openSession.startedAt;
          const expectedFreeAtMs = openSession.expectedFreeAt;
          base.sessionStartedAt = startedAt;
          base.expectedFreeAt = new Date(expectedFreeAtMs);
          base.estimatedMinutesUntilFree = Math.max(0, Math.round((expectedFreeAtMs - nowMs) / 60000));
        }
        return base;
      })
    );

    const customerIds = result
      .map((r) => r._customerId)
      .filter((id) => id != null);
    const returningIds = new Set(
      customerIds.length === 0
        ? []
        : (await Customer.find({ _id: { $in: customerIds }, orderCount: { $gt: 1 } }).select('_id').lean()).map(
            (c) => c._id.toString()
          )
    );
    const tablesWithReturning = result.map((r) => {
      const { _customerId, ...rest } = r;
      return {
        ...rest,
        returningGuest: _customerId != null && returningIds.has(_customerId.toString()),
      };
    });

    const waitlistWithEstimates = computeWaitEstimates(
      openSessionsWithExpectedFreeAt,
      waitlistEntries,
      avgDiningMin,
      turnoverBufferMin
    );

    res.json({
      tables: tablesWithReturning,
      requireTableOccupancy: !!settings.requireTableOccupancy,
      waitingCount: waitlistEntries.length,
      waitlist: waitlistWithEstimates.map(({ _id, guestName, partySize, createdAt, position, estimatedWaitMinutes }) => ({
        _id,
        guestName,
        partySize,
        createdAt,
        position,
        estimatedWaitMinutes,
      })),
    });
  } catch (err) {
    next(err);
  }
}

/** Rule-based seating suggestions: match waitlist order to tables/merged groups by capacity, ordered by "empty first" (expected free time). */
export async function getSeatingSuggestions(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const now = Date.now();
    const nowMs = now;
    const [restaurant, tablesRaw, openSessions, waitlistEntries, mergedGroups, learnedAvgDining] = await Promise.all([
      Restaurant.findById(restaurantId).select('plan settings').lean(),
      Table.find({ restaurantId, isActive: true }).select('_id tableNumber label capacity tableType').lean(),
      TableSession.find({ restaurantId, endedAt: null }).select('tableId startedAt billRequestedAt').lean(),
      WaitlistEntry.find({ restaurantId, status: 'waiting' }).sort({ createdAt: 1 }).lean(),
      MergedTable.find({ restaurantId }).lean(),
      getLearnedAvgDiningMinutes(restaurantId),
    ]);
    if (!hasPlanFeature(restaurant, 'waitlist')) {
      return res.status(403).json({ error: 'Waitlist is available on Growth plan and above' });
    }

    const tables = (tablesRaw || []).filter((t) => t.tableType !== 'room');

    const settings = restaurant?.settings || {};
    const avgDiningMin = learnedAvgDining != null ? learnedAvgDining : (Number(settings.avgDiningDurationMinutes) || DEFAULT_AVG_DINING_MINUTES);
    const avgMs = avgDiningMin * 60 * 1000;
    const billToFreeMs = BILL_TO_FREE_MINUTES * 60 * 1000;

    const tableIdToExpectedFreeMs = new Map();
    tables.forEach((t) => {
      const id = t._id.toString();
      tableIdToExpectedFreeMs.set(id, nowMs);
    });
    openSessions.forEach((s) => {
      const startedAtMs = s.startedAt?.getTime ? s.startedAt.getTime() : new Date(s.startedAt).getTime();
      let expectedFreeAtMs = startedAtMs + avgMs;
      if (s.billRequestedAt) {
        const billMs = s.billRequestedAt.getTime ? s.billRequestedAt.getTime() : new Date(s.billRequestedAt).getTime();
        expectedFreeAtMs = Math.min(expectedFreeAtMs, billMs + billToFreeMs);
      }
      tableIdToExpectedFreeMs.set(s.tableId.toString(), expectedFreeAtMs);
    });

    const tableMap = new Map(tables.map((t) => [t._id.toString(), t]));

    const tableOptions = tables.map((t) => {
      const id = t._id.toString();
      const expectedFreeAtMs = tableIdToExpectedFreeMs.get(id) ?? nowMs;
      const expectedFreeInMinutes = Math.max(0, Math.round((expectedFreeAtMs - nowMs) / 60000));
      return {
        type: 'table',
        id: t._id,
        idStr: id,
        tableNumber: t.tableNumber,
        label: `Table ${t.tableNumber}${t.label ? ` — ${t.label}` : ''}`,
        capacity: t.capacity ?? 4,
        expectedFreeAtMs,
        expectedFreeInMinutes,
      };
    });

    const dineInIdSet = new Set(tables.map((t) => t._id.toString()));
    const mergedOptions = mergedGroups
      .filter((g) => (g.tableIds || []).length >= 2 && (g.tableIds || []).every((id) => dineInIdSet.has(id.toString())))
      .map((g) => {
        const tableIds = (g.tableIds || []).map((id) => id.toString());
        const expectedFreeAtMs = tableIds.reduce((max, id) => Math.max(max, tableIdToExpectedFreeMs.get(id) ?? nowMs), 0);
        const expectedFreeInMinutes = Math.max(0, Math.round((expectedFreeAtMs - nowMs) / 60000));
        return {
          type: 'merged',
          id: g._id,
          idStr: g._id.toString(),
          tableIds,
          label: g.label || `Merged (${tableIds.length} tables)`,
          combinedCapacity: g.combinedCapacity ?? 0,
          expectedFreeAtMs,
          expectedFreeInMinutes,
        };
      });

    const usedTableIds = new Set();
    const usedMergedIds = new Set();
    const MAX_ALTERNATIVES = 3;

    const suggestions = waitlistEntries.map((entry) => {
      const partySize = Math.max(1, Number(entry.partySize) || 1);
      const guestName = entry.guestName || '';

      const tableCandidates = tableOptions
        .filter((o) => o.capacity >= partySize && !usedTableIds.has(o.idStr))
        .sort((a, b) => a.expectedFreeAtMs - b.expectedFreeAtMs);
      const mergedCandidates = mergedOptions
        .filter((o) => o.combinedCapacity >= partySize && !usedMergedIds.has(o.idStr) && o.tableIds.every((id) => !usedTableIds.has(id)))
        .sort((a, b) => a.expectedFreeAtMs - b.expectedFreeAtMs);

      const allOptions = [
        ...tableCandidates.map((o) => ({ ...o, kind: 'table' })),
        ...mergedCandidates.map((o) => ({ ...o, kind: 'merged' })),
      ].sort((a, b) => a.expectedFreeAtMs - b.expectedFreeAtMs);

      const primary = allOptions[0] || null;
      const alternatives = allOptions.slice(1, 1 + MAX_ALTERNATIVES).map((o) => ({
        tableId: o.kind === 'table' ? o.id : undefined,
        tableLabel: o.kind === 'table' ? o.label : undefined,
        mergedGroupId: o.kind === 'merged' ? o.id : undefined,
        mergedGroupLabel: o.kind === 'merged' ? o.label : undefined,
        expectedFreeInMinutes: o.expectedFreeInMinutes,
      }));

      let suggestedTableId = null;
      let suggestedTableLabel = null;
      let suggestedMergedGroupId = null;
      let suggestedMergedGroupLabel = null;
      let expectedFreeInMinutes = 0;
      let reason = null;

      if (primary) {
        expectedFreeInMinutes = primary.expectedFreeInMinutes;
        if (primary.kind === 'table') {
          suggestedTableId = primary.id;
          suggestedTableLabel = primary.label;
          usedTableIds.add(primary.idStr);
        } else {
          suggestedMergedGroupId = primary.id;
          suggestedMergedGroupLabel = primary.label;
          usedMergedIds.add(primary.idStr);
          primary.tableIds.forEach((id) => usedTableIds.add(id));
        }
      } else {
        reason = `No table with capacity ${partySize}`;
      }

      return {
        waitlistEntryId: entry._id,
        guestName,
        partySize,
        position: 0,
        suggestedTableId,
        suggestedTableLabel,
        suggestedMergedGroupId,
        suggestedMergedGroupLabel,
        expectedFreeInMinutes,
        alternatives,
        reason,
      };
    });

    suggestions.forEach((s, index) => {
      s.position = index + 1;
    });

    res.json({ suggestions });
  } catch (err) {
    next(err);
  }
}

export async function updateOrderStatus(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const { status } = req.body;
    if (!status || !VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Valid status required' });
    }
    const update = { status };
    if (status === 'preparing') {
      update.preparingAt = new Date();
      const existingOrder = await Order.findOne({ _id: orderId, restaurantId }).select('items').lean();
      if (existingOrder?.items?.length) {
        const menuItemIds = [...new Set((existingOrder.items || []).map((i) => i.menuItemId).filter(Boolean))];
        const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId })
          .select('_id prepTime')
          .lean();
        const prepTimeByItem = Object.fromEntries(menuItems.map((m) => [m._id.toString(), m.prepTime ?? 10]));
        const orderItemsWithPrepTime = (existingOrder.items || []).map((i) => ({
          menuItemId: i.menuItemId,
          prepTime: prepTimeByItem[i.menuItemId?.toString()] ?? 10,
        }));
        const newEta = await calculateETA(restaurantId, orderItemsWithPrepTime);
        update.estimatedTime = newEta;
      }
    }
    if (status === 'ready') update.readyAt = new Date();
    const order = await Order.findOneAndUpdate(
      { _id: orderId, restaurantId },
      { $set: update },
      { new: true }
    );
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const io = req.app.get('io');
    if (io) {
      const payload = order.toObject();
      io.to(`restaurant:${restaurantId}`).emit('order:updated', payload);
      io.of('/customer').to(`order:${orderId}`).emit('order:updated', payload);
      if (order.status === 'ready') {
        io.to(`restaurant:${restaurantId}`).emit('order:ready', payload);
      }
    }

    if (order.status === 'preparing') {
      const etaMin = order.estimatedTime != null ? Number(order.estimatedTime) : 15;
      sendPushForOrder(order._id, 'Order preparing', `Your order is being prepared. Ready in ~${etaMin} min.`)
        .catch((err) => console.error('[push]', err.message));
    }
    if (order.status === 'ready') {
      sendPushForOrder(order._id, 'Order ready', 'Your order is ready and being prepared to serve.')
        .catch((err) => console.error('[push]', err.message));
    }
    if (order.status === 'served') {
      sendPushForOrder(order._id, 'Enjoy your meal!', 'Tap to see what to try next.', {
        tag: 'serve-' + order._id,
        action: 'open_waiter_after_serve',
        orderNumber: order.orderNumber,
        restaurantId: order.restaurantId?.toString?.(),
      }).catch((err) => console.error('[push]', err.message));
    }
    if (order.status === 'out_for_delivery') {
      sendPushForOrder(order._id, 'Out for delivery', 'Your order is on the way.')
        .catch((err) => console.error('[push]', err.message));
    }

    res.json(order);
  } catch (err) {
    next(err);
  }
}

export async function assignRider(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const { riderId } = req.body;
    if (!riderId) {
      return res.status(400).json({ error: 'riderId required' });
    }
    const rider = await Rider.findOne({ _id: riderId, restaurantId, isActive: true }).lean();
    if (!rider) {
      return res.status(404).json({ error: 'Rider not found' });
    }
    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    if (order.orderType !== 'delivery') {
      return res.status(400).json({ error: 'Only delivery orders can have a rider assigned' });
    }
    order.delivery = order.delivery || {};
    order.delivery.riderId = rider._id;
    order.delivery.riderName = rider.name;
    order.status = 'out_for_delivery';
    await order.save();

    const io = req.app.get('io');
    if (io) {
      const payload = order.toObject();
      io.to(`restaurant:${restaurantId}`).emit('order:updated', payload);
      io.of('/customer').to(`order:${orderId}`).emit('order:updated', payload);
    }

    sendPushForOrder(order._id, 'Out for delivery', 'Your order is on the way.')
      .catch((err) => console.error('[push]', err.message));

    res.json(order);
  } catch (err) {
    next(err);
  }
}
