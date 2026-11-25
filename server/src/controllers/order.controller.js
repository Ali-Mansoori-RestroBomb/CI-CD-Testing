import mongoose from 'mongoose';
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
import { calculateETA, quickETA } from '../services/eta.service.js';
import { validateBuildYourComboLine, isBuildYourComboRequestLine } from '../services/combo.service.js';
import { enrichOrderPayloadWithQueuePosition } from '../services/queuePosition.service.js';
import { notifyRegisterClosedOnOrder } from '../services/cashRegisterReminder.service.js';
import { validateDeliverability } from '../services/delivery.service.js';
import { computeSessionBill, isItemAdjustmentReason, normalizeDiscountType, isItemVoided, orderRawSubtotal, lineTotal } from '../services/sessionBill.service.js';
import { resyncSessionOrderTotals } from '../services/sessionTotals.service.js';
import { billKeyAddFields, settledMatch } from '../utils/orderRollup.js';
import {
  printOrderReceipt,
  printTokenSlip,
  buildEscPosOrderReceipt,
  buildEscPosBillReceipt,
  sendEscPosToLan,
  queuePrintJob,
  PRINT_RESTAURANT_FIELDS,
} from '../services/printer.service.js';
import { TENDER_METHODS } from '../utils/paymentTender.js';
import { isValidPhone, isValidCustomerName } from '../utils/phone.js';
import { resolveIntake, shouldSkipAppBill } from '../utils/intake.js';

import { autoPresetCharges } from '../utils/presetCharges.js';
import { printOrderKOT, buildEscPosKOT } from '../services/kot.service.js';
import { BILL_KEY } from '../utils/printerRoles.js';
import { sendPushForOrder, getOrderPushContext } from '../services/push.service.js';
import { sendOrderWhatsApp } from '../services/whatsapp.service.js';
import { computePreparingEta, sendStatusTransitionAlerts } from '../services/orderStatusEffects.js';
import { buildOrderInvoiceBuffer } from '../services/whatsapp/orderInvoice.js';
import { sendEbillWhatsApp } from '../services/whatsapp/ebillDelivery.js';
import { dispatchDeliveryOrder } from '../services/deliveryDispatch.service.js';
import { notifyRider } from '../services/riderNotify.service.js';
import { setConsent } from '../services/whatsapp/consent.service.js';
import { hasPlanFeature } from '../config/plans.js';
import { resolveAppliedOffer, recomputeAppliedOffer, resolveOrderCombos, recomputeAutoCombos } from '../services/offer.service.js';
import { getActivePriceOverrides } from '../services/offerPrice.service.js';
import { computeWaitEstimatesSmart, getSmartAvgDining, getSmartSeatingSuggestions } from '../services/waitlistEngine.js';
import { getCurrentSlotIds, isItemAvailableInSlot } from '../utils/serviceSlots.js';
import { routeOrderDeduction, routeOrderRestore, isInventoryV2 } from '../services/v2/stockRouter.js';
import { withWholeOrderRestoreClaim } from '../services/v2/orderStockClaim.js';
import { computeInternalValues } from '../utils/internalPunch.js';
import { comparePassword } from '../services/auth.service.js';
import { reconcileOrder } from '../services/orderReconcile.service.js';
import { buildOrderItems } from '../services/orderItems.service.js';
import { addRoundToOrder } from '../services/orderRound.service.js';
import { buildWaveProgress } from '../utils/waveProgress.js';
import { orderMatchesStation } from '../utils/stationFilter.js';
import { recordOrderAudit } from '../services/orderAudit.service.js';
// The one claimed whole-order restore, shared rather than re-implemented — see
// its JSDoc in orderApproval.controller.js, which exports it for exactly this.
import { restoreOrderStock } from './orderApproval.controller.js';
import OrderAudit from '../models/OrderAudit.js';
import Staff from '../models/Staff.js';
import { scheduleBrainCustomerMemoryUpdate } from '../services/customerMemory.service.js';
import { attributeOrderToCustomer } from '../services/customerContact.service.js';
import { reserveRoundNumbering, finalizeFirstCheck } from '../services/checkNumber.service.js';
import AggregatorAlert from '../models/AggregatorAlert.js';
import { setDynoTargetStatus } from '../services/dynoStatusTransition.service.js';
import { isValidGstin } from '../utils/gstin.js';
import { optionAllowedForVariant } from '../utils/variantModifiers.js';
import { isRestaurantOpen } from '../utils/operatingHours.js';
import { businessWindow } from '../utils/businessWindow.js';
import {
  resolveCustomer,
  creditLoyaltyPoints,
  previewRedeem,
  commitRedeem,
} from '../services/loyalty.service.js';
import { recordRedemption } from '../services/offerRedemption.service.js';
import { resolveZonePrice, resolveModifierPriceAdjust } from '../utils/zonePrice.js';
import prepStats from '../services/kitchen/prepStats.instance.js';
import { createNotification, orderNotificationType } from '../services/notification.service.js';
import { serveReadyNotice } from '../services/kitchen/serveReadyNotice.js';
import { emitToBoards } from '../sockets/rooms.js';
import { decideFence } from '../services/selfMarkFence.service.js';
import { isUnifiedKds, unifiedKitchenOrders, unifiedBoardStatusClause } from '../services/kds/kdsBoard.js';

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
// Upper bound on a fee typed at the POS (client/src/utils/deliveryFee.js mirrors it).
const MAX_DELIVERY_FEE = 5000;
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

const COURSE_LABELS = { 1: 'Starters', 2: 'Main Course', 3: 'Rice/Bread', 4: 'Desserts', 5: 'Beverages' };

/**
 * Atomically find or create an open TableSession for a given table.
 * Using findOneAndUpdate with upsert:true prevents the find-then-create race
 * that produced duplicate open sessions when PWA startTableSession and
 * createOrder fired near-simultaneously.
 *
 * $setOnInsert only runs when a new document is created; $set runs always.
 *
 * @param {{ restaurantId: ObjectId, tableId: ObjectId, now: Date, ownerTokenHash?: string }} opts
 * @returns {Promise<mongoose.Document>}
 */
/**
 * A punch slower than this gets one log line with its phase breakdown. Set high
 * enough that a healthy outlet logs nothing at all.
 */
const PUNCH_SLOW_MS = Number(process.env.PUNCH_SLOW_MS) || 1500;

export async function upsertOpenSession({ restaurantId, tableId, now = new Date(), ownerTokenHash, customerName, customerPhone } = {}) {
  // Merged seating: if this table is linked into another table's open session
  // (big group, one bill), every punch here belongs to THAT session — never a
  // fresh one of its own.
  const linked = await TableSession.findOneAndUpdate(
    { restaurantId, mergedTableIds: tableId, endedAt: null },
    { $set: { lastActivityAt: now } },
    { new: true }
  );
  if (linked) return linked;
  const setOnInsert = { restaurantId, tableId, startedAt: now };
  if (ownerTokenHash) setOnInsert.ownerTokenHash = ownerTokenHash;
  // Stamp the customer onto the session at CREATION (first-punch-wins, no extra write) so the
  // bill, loyalty lookup (getTableBill reads openSession.customerPhone) and settle sheet see
  // the customer captured in Fast POS — not just the order. Only on insert, so later punches
  // never clobber a customer already on the session.
  if (customerName) setOnInsert.customerName = customerName;
  if (customerPhone) setOnInsert.customerPhone = customerPhone;
  const session = await TableSession.findOneAndUpdate(
    { restaurantId, tableId, endedAt: null },
    {
      $setOnInsert: setOnInsert,
      $set: { lastActivityAt: now },
    },
    { upsert: true, new: true }
  );
  return session;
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

/**
 * LEGACY sold-out mechanism: a per-dish counter (MenuItem.stockRemaining),
 * decremented per sale and reset nightly by resetDailyStock.
 *
 * Still live, and deliberately so. For an outlet not yet on inventory v2 this
 * IS how dishes sell out; deleting it would silently stop that. Its call sites
 * are guarded by isInventoryV2, so it never runs alongside the v2 rule engine —
 * the two-owners bug was both mechanisms writing isAvailable for one outlet,
 * not the existence of two mechanisms across different outlets.
 *
 * Retires in Slice 7, once the last outlet has cut over.
 */
async function deductItemStock(orderItems, restaurantId, io) {
  try {
    const qtyMap = new Map();
    for (const line of orderItems) {
      const q = line.quantity || 1;
      if (line.menuItemId) {
        const key = line.menuItemId.toString();
        qtyMap.set(key, (qtyMap.get(key) || 0) + q);
      }
      for (const sel of line.comboSelections || []) {
        if (sel.menuItemId) {
          const key = sel.menuItemId.toString();
          qtyMap.set(key, (qtyMap.get(key) || 0) + q);
        }
      }
    }
    const ids = [...qtyMap.keys()];
    const tracked = await MenuItem.find({
      _id: { $in: ids },
      restaurantId,
      stockTrackingEnabled: true,
    }).select('_id stockRemaining dailyStock');
    if (!tracked.length) return;
    for (const item of tracked) {
      const deduct = qtyMap.get(item._id.toString()) || 0;
      if (!deduct) continue;
      const newRemaining = Math.max(0, item.stockRemaining - deduct);
      const update = { stockRemaining: newRemaining };
      if (newRemaining <= 0) {
        update.isAvailable = false;
        update.unavailableReason = 'sold_out';
      }
      await MenuItem.updateOne({ _id: item._id }, { $set: update });
      if (io) {
        emitToBoards(io, restaurantId, 'menu:stock_update', { menuItemId: item._id.toString(), stockRemaining: newRemaining, isAvailable: newRemaining > 0 });
      }
    }
  } catch (err) {
    console.error('[stock] deductItemStock error:', err.message);
  }
}

/**
 * Which service area an order was taken in.
 *
 * Dine-in reads the table. Counter and delivery have no meaningful table — every
 * counter order is assigned the outlet's single counter-type table — so the POS
 * device that rang it is the only thing that can distinguish the Main counter
 * from the Toy shop. Unknown device or unset field returns undefined: an unset
 * area routes to the global printers, which is correct, whereas a guess is not.
 */
function resolveServiceArea({ table, deviceId, restaurant, isCounterOrDelivery }) {
  if (!isCounterOrDelivery) return table?.floorOrWing || undefined;
  if (!deviceId) return undefined;
  const devices = Array.isArray(restaurant?.offlineDevices) ? restaurant.offlineDevices : [];
  return devices.find((d) => d.deviceId === deviceId)?.areaName || undefined;
}

/** Customer socket: include queuePosition for counter orders when Mongo supports $dateToString timezone. */
async function emitOrderUpdatedWithQueuePosition(io, restaurantId, orderDoc) {
  if (!io) return;
  const payload = await enrichOrderPayloadWithQueuePosition(orderDoc);
  emitToBoards(io, restaurantId, 'order:updated', payload);
  const oid = orderDoc._id?.toString?.();
  if (oid) {
    io.of('/customer').to(`order:${oid}`).emit('order:updated', payload);
  }
  return payload;
}

export const CREATE_ORDER_RESTAURANT_FIELDS = [
  ...PRINT_RESTAURANT_FIELDS.split(' ').filter((f) => f && !f.startsWith('paymentConfig.')),
  'paymentConfig', 'plan', 'location',
].join(' ');

/**
 * A new round makes the printed bill stale, so the tile must leave "Bill printed".
 * Best-effort: the order is already saved, so a failed bookkeeping write must never
 * 500 the punch (staff would re-punch and duplicate it). A stale billPrintedAt is
 * cosmetic and self-corrects on the next print or settle.
 */
async function clearBillPrintedAtBestEffort(order, label) {
  if (!order.sessionId) return;
  try {
    await TableSession.updateOne({ _id: order.sessionId, restaurantId: order.restaurantId }, { $unset: { billPrintedAt: 1 } });
  } catch (e) {
    console.error(`[${label}] clear billPrintedAt failed (order already saved), session ${String(order.sessionId)}:`, e.message);
  }
}

export async function createOrder(req, res, next) {
  try {
    const {
      restaurantId,
      tableId,
      tableToken,
      orderType: orderTypeBody = 'dine_in',
      items,
      customerId: customerIdBody,
      customerName,
      customerPhone,
      delivery: deliveryPayload,
      moodSelected,
      paymentMethod: paymentMethodBody,
      offerCode,
      offerId,
      isTakeaway: isTakeawayBody,
      source: sourceBody,
      customerNote: customerNoteBody,
    } = req.body;

    if (!restaurantId || !items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'restaurantId and items (array) required' });
    }
    if (items.length > MAX_ITEMS) {
      return res.status(400).json({ error: `Maximum ${MAX_ITEMS} items per order` });
    }
    // Validate customer contact when provided (we can't OTP-verify, but the format must be real).
    if (customerPhone != null && String(customerPhone).trim() && !isValidPhone(customerPhone)) {
      return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
    }
    if (customerName != null && String(customerName).trim() && !isValidCustomerName(customerName)) {
      return res.status(400).json({ error: 'Enter a valid name.' });
    }
    for (const line of items) {
      const q = Number(line.quantity);
      if (!Number.isInteger(q) || q < 1 || q > MAX_QTY) {
        return res.status(400).json({ error: `Each item quantity must be between 1 and ${MAX_QTY}` });
      }
      if (line.comboTemplateId && line.menuItemId) {
        return res.status(400).json({
          error: 'Build-your-combo lines must not include menuItemId; use comboSelections only.',
        });
      }
      /**
       * SECURITY. This endpoint is mounted UNAUTHENTICATED (app.js: POST
       * /api/v1/orders) — a diner scanning a table QR has no login. Every other
       * line is priced from the menu server-side precisely so a crafted request
       * cannot name its own price.
       *
       * A line carrying a name and price but NO menuItemId used to skip that and
       * be taken at face value, so anyone holding a table token — which is every
       * customer — could add "Paneer Butter Masala" at 0 and have the kitchen
       * print it. Nothing legitimate sends one here: staff punch through
       * /orders/manual, aggregator lines arrive via the webhook service, and a
       * build-your-combo line is the one menuItemId-less shape, allowed above.
       *
       * Rejected outright rather than silently dropped, so a real client bug
       * surfaces instead of a diner's order quietly losing a dish.
       */
      if (!line.menuItemId && !isBuildYourComboRequestLine(line)) {
        return res.status(400).json({ error: 'Each item must reference a menu item.' });
      }
    }

    const isDelivery = orderTypeBody === 'delivery';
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
    }
    const isCounter = !isDelivery && table?.tableType === 'counter';
    if (!isDelivery && table && !isCounter) {
      const rateKey = `${restaurantId}:${table._id.toString()}`;
      if (!checkOrderRateLimit(rateKey)) {
        return res.status(429).json({ error: 'Too many orders from this table. Please try again in a minute.' });
      }
    }
    if (isDelivery) {
      if (!deliveryPayload?.address?.trim()) {
        return res.status(400).json({ error: 'Delivery address required for delivery orders' });
      }
      if (!deliveryPayload?.pinCode || String(deliveryPayload.pinCode).trim().length !== 6) {
        return res.status(400).json({ error: '6-digit pin code required for delivery' });
      }
      if (deliveryPayload?.phone != null && String(deliveryPayload.phone).trim() && !isValidPhone(deliveryPayload.phone)) {
        return res.status(400).json({ error: 'Enter a valid 10-digit delivery mobile number.' });
      }
      const restaurant = await Restaurant.findById(restaurantId).select('settings plan.tier segment').lean();
      const deliveryAllowed = restaurant?.settings?.deliveryEnabled === true || restaurant?.segment === 'cloud_kitchen';
      if (!deliveryAllowed) {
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

    const menuItemIds = items.filter((i) => !isBuildYourComboRequestLine(i)).map((i) => i.menuItemId).filter(Boolean);
    const [restaurantForSlot, menuItems] = await Promise.all([
      Restaurant.findById(restaurantId).select('settings.timezone settings.serviceSlots settings.zonePricing').lean(),
      menuItemIds.length
        ? MenuItem.find({
            _id: { $in: menuItemIds },
            restaurantId,
            isAvailable: true,
          }).lean()
        : Promise.resolve([]),
    ]);
    const menuMap = new Map(menuItems.map((m) => [m._id.toString(), m]));
    const currentSlotIds = getCurrentSlotIds(restaurantForSlot || {});

    const orderItems = [];
    let subtotal = 0;
    const prepTimes = [];

    if (items.some(isBuildYourComboRequestLine)) {
      const rPlan = await Restaurant.findById(restaurantId).select('plan').lean();
      if (!hasPlanFeature(rPlan, 'buildYourCombo')) {
        return res.status(403).json({ error: 'Build-your-combo is not included in your plan' });
      }
    }

    for (const line of items.filter(isBuildYourComboRequestLine)) {
      const result = await validateBuildYourComboLine(restaurantId, { ...line, source: sourceBody });
      if (!result.valid) {
        return res.status(400).json({ error: result.error });
      }
      orderItems.push(result.orderItem);
      subtotal += result.orderItem.price * result.orderItem.quantity;
      prepTimes.push({ prepTime: result.prepTime });
    }

    // B4 — fetch active price-override offers once per request so the item loop
    // can accept a happy-hour price without an extra round-trip per line.
    const priceOverrides = await getActivePriceOverrides(restaurantId);

    // Zone from the order's table (server-authoritative — no client-driven zone undercharge).
    // Dine-in AC table → 'ac'; counter/delivery/non-AC → null (base).
    const orderZone = table?.isAc === true ? 'ac' : null;
    const globalZoneCfg = restaurantForSlot?.settings?.zonePricing;

    for (const line of items) {
      if (isBuildYourComboRequestLine(line)) continue;
      // No client-priced line can reach here — see the menuItemId guard in
      // validation above. Open items belong on the AUTHENTICATED staff endpoint.
      const menuItem = menuMap.get(line.menuItemId?.toString());
      if (!menuItem || !line.quantity || line.quantity < 1) continue;
      if (currentSlotIds.length > 0 && !currentSlotIds.some((sid) => isItemAvailableInSlot(menuItem, sid))) {
        return res.status(400).json({
          error: 'One or more items are not available in the current service slot. Please check the menu.',
        });
      }
      const qty = Number(line.quantity);

      // Resolve size row: matched priceVariant or item-level.
      const variantRow = line.variantKey
        ? (menuItem.priceVariants || []).find((v) => v.key === String(line.variantKey))
        : null;

      // Dual-path: legacy zone items (ac/non_ac priceVariants, no zonePricingMode) use
      // the selected variant price directly (no markup) — mirrors the display.
      const isLegacyZoneItem = menuItem.zonePricingMode == null
        && (menuItem.priceVariants || []).some((v) => v.key === 'ac' || v.key === 'non_ac');
      let price;
      if (isLegacyZoneItem) {
        // legacy: the client variantKey already selected the zone variant; use its price as-is (no markup)
        price = variantRow ? Number(variantRow.price) : Number(menuItem.price) || 0;
      } else {
        price = resolveZonePrice(variantRow || menuItem, {
          zone: orderZone,
          mode: menuItem.zonePricingMode,
          globalZoneCfg,
        });
      }

      // B4: happy-hour override only reduces the price (discount semantics — matches display).
      const overridePrice = priceOverrides.get(String(menuItem._id));
      if (overridePrice !== undefined && overridePrice < price) {
        price = overridePrice;
      }
      let selectedModifiers = [];
      const rawModifiers = Array.isArray(line.selectedModifiers) ? line.selectedModifiers : [];
      const groups = menuItem.modifierGroups || [];
      for (const grp of groups) {
        const chosen = rawModifiers.filter((m) => String(m.modifierGroupId || m.groupId) === String(grp.id));
        for (const ch of chosen) {
          const opt = (grp.options || []).find((o) => String(o.id) === String(ch.optionId || ch.optionId));
          // A flavour that does not exist in the chosen size (#11). The POS hides
          // these, so this is a stale screen or a direct API call — refuse rather
          // than drop it silently, which would send a plain cup to the kitchen.
          if (opt && !optionAllowedForVariant(opt, line.variantKey)) {
            return res.status(400).json({
              error: `${opt.label || 'That option'} is not available in ${variantRow?.label || 'this size'}`,
            });
          }
          if (opt) {
            selectedModifiers.push({
              modifierGroupId: grp.id,
              optionId: opt.id,
              label: opt.label || ch.label,
              priceAdjust: resolveModifierPriceAdjust(opt, menuItem, orderZone, globalZoneCfg),
            });
          }
        }
      }
      const modifierTotal = selectedModifiers.reduce((s, m) => s + (Number(m.priceAdjust) || 0), 0);
      price += modifierTotal;
      const itemSource = ['manual', 'upsell', 'checkout_upsell', 'reorder', 'mood', 'waiter'].includes(line.source)
        ? line.source
        : 'manual';
      const orderItem = {
        menuItemId: menuItem._id,
        name: menuItem.name,
        price,
        quantity: qty,
        instructions: line.instructions ? String(line.instructions).slice(0, 200) : undefined,
        variantKey: line.variantKey != null ? String(line.variantKey).slice(0, 50) : undefined,
        variantLabel: line.variantLabel != null ? String(line.variantLabel).slice(0, 100) : undefined,
        selectedModifiers: selectedModifiers.length ? selectedModifiers : undefined,
        courseOrder: (Number(line.courseOrder) >= 1 && Number(line.courseOrder) <= 5) ? Number(line.courseOrder) : (menuItem.courseOrder ?? 3),
        category: menuItem.category,
        source: itemSource,
      };
      if (line.isCombo || menuItem.isCombo) orderItem.isCombo = true;
      if (line.comboTemplateId) orderItem.comboTemplateId = line.comboTemplateId;
      if (Array.isArray(line.comboSelections) && line.comboSelections.length > 0) {
        orderItem.comboSelections = line.comboSelections.map((s) => ({
          step: s.step,
          menuItemId: s.menuItemId,
          name: s.name,
          variantId: s.variantId,
        }));
      }
      orderItems.push(orderItem);
      subtotal += price * qty;
      prepTimes.push({ prepTime: menuItem.prepTime ?? 10 });
    }

    if (orderItems.length === 0) {
      return res.status(400).json({ error: 'No valid items' });
    }

    const customerNoteSanitized = customerNoteBody
      ? String(customerNoteBody).trim().slice(0, 200) || undefined
      : undefined;

    // PRINT_RESTAURANT_FIELDS: this order's bill/KOT is printed below, and the
    // receipt reads logo/logoPrint, owner.phone, address, GSTIN, FSSAI… — none of
    // which this projection used to fetch. Every kiosk / QR / customer-app bill
    // printed without its logo and mobile number while the same order settled at
    // the POS printed both (Benne Podi Ahmedabad, ORD-0022, 2026-10-02).
    // paymentConfig is needed whole (prepay), so its print sub-paths fold into it —
    // a parent and its child together are a Mongoose path collision.
    const restaurant = await Restaurant.findById(restaurantId).select(CREATE_ORDER_RESTAURANT_FIELDS).lean();
    const settings = restaurant?.settings || {};
    if (!isRestaurantOpen(restaurant)) {
      return res.status(403).json({ error: 'Restaurant is currently closed' });
    }
    // Location check (flags.pwaGeofence, 9 Teas #15): someone with a photo of the
    // table QR could order from anywhere. Applies to every non-delivery order — the
    // intake label comes from the request, so exempting 'kiosk' would be a bypass;
    // the kiosk sends no location and is therefore never refused, only flagged.
    let locationCheck;
    const shopCoords = restaurant?.location?.coordinates;
    const hasShop = Array.isArray(shopCoords) && shopCoords.length >= 2
      && Number.isFinite(shopCoords[0]) && Number.isFinite(shopCoords[1])
      && !(shopCoords[0] === 0 && shopCoords[1] === 0);
    if (restaurant?.flags?.pwaGeofence === true && !isDelivery && hasShop) {
      const loc = req.body?.customerLocation || {};
      const fence = decideFence({
        lat: Number(loc.lat),
        lng: Number(loc.lng),
        accuracy: Number(loc.accuracy),
        anchorLat: shopCoords[1],
        anchorLng: shopCoords[0],
        fenceMeters: restaurant.settings?.pwaGeofenceMeters ?? 150,
      });
      if (!fence.accepted) {
        return res.status(403).json({
          error: 'TOO_FAR',
          message: `You need to be at ${restaurant.name || 'the restaurant'} to order. Please scan the QR at your table.`,
        });
      }
      locationCheck = {
        verdict: fence.verdict === 'ok' ? 'ok' : 'no_location',
        ...(fence.distanceMeters != null ? { distanceMeters: Math.round(fence.distanceMeters) } : {}),
        ...(Number.isFinite(Number(loc.accuracy)) ? { accuracy: Math.round(Number(loc.accuracy)) } : {}),
      };
    }
    if (!isDelivery && !isCounter && table && settings.requireTableOccupancy === true && table.orderingEnabled !== true) {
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
      try {
        ({ appliedOffer, discountAmount } = await resolveAppliedOffer({
          restaurantId,
          offerId,
          offerCode,
          items: orderItems,
          subtotal,
        }));
      } catch (err) {
        if (err.status === 400) {
          return res.status(400).json({
            error: err.message,
            ...(err.missingComboItems && { missingComboItems: err.missingComboItems }),
          });
        }
        throw err;
      }
    }

    // Auto-combos: automatic, stackable, computed from the cart — independent of
    // the single manual appliedOffer slot above. Reduces the total like a
    // price-override layer (see resolveAutoCombos).
    const { appliedCombos, totalDiscount: comboDiscount } = await resolveOrderCombos(
      restaurantId,
      orderItems.map((i) => ({ menuItemId: i.menuItemId, price: i.price, quantity: i.quantity })),
      appliedOffer?.offerId || null,
    );
    discountAmount += comboDiscount;

    const subtotalAfterDiscount = subtotal - discountAmount;

    let deliveryCharge = 0;
    let deliveryValidation = null;
    if (isDelivery) {
      const minOrderValue = Number(settings.minOrderValue) || 0;
      if (subtotalAfterDiscount < minOrderValue) {
        return res.status(400).json({
          error: `Minimum order value is ₹${minOrderValue}`,
        });
      }
      const pinCode = deliveryPayload?.pinCode ? String(deliveryPayload.pinCode).trim() : null;
      const customerCoords =
        deliveryPayload?.lat != null && deliveryPayload?.lng != null ? [Number(deliveryPayload.lng), Number(deliveryPayload.lat)] : null;
      deliveryValidation = await validateDeliverability(restaurant, pinCode, customerCoords, { prepMinutes: undefined });
      if (!deliveryValidation.deliverable) {
        return res.status(400).json({ error: deliveryValidation.message || 'We don\'t deliver to your area' });
      }
      deliveryCharge = (deliveryValidation.totalDeliveryFee ?? Number(settings.deliveryCharge)) || 0;
    }

    const prepETA = await calculateETA(restaurantId, prepTimes);
    const estimatedTime =
      isDelivery && deliveryValidation
        ? prepETA + (settings.deliveryBufferMinutes ?? 20)
        : prepETA;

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
    let session = null;
    if (!isDelivery && table && !isCounter) {
      session = await upsertOpenSession({
        restaurantId,
        tableId: table._id,
        now: new Date(),
        customerName: customerNameFinal,
        customerPhone: customerPhoneFinal,
      });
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
    const railMode = settings.kitchen?.railModeEnabled === true;
    const useRail = railMode && !isRoomOrder && !needsPrePay && !isCounter;

    // ---------- Loyalty redeem (self-order / kiosk): reduce the bill by the
    // redeemed points' value. The client only previews; the server re-validates
    // via previewRedeem and clamps to the bill. A raced/invalid redeem SKIPS
    // (order placed at full price) — it must never 500. Mirrors createManualOrder.
    const loyaltyRedeemPointsBody = req.body?.loyaltyRedeemPoints != null
      ? Math.floor(Number(req.body.loyaltyRedeemPoints))
      : 0;
    let loyaltyRedeemAmount = 0;
    let loyaltyRedeemCustomer = null;
    let loyaltyRedeemPreview = null;
    const loyaltyEnabled = restaurant?.settings?.loyalty?.enabled === true
      && hasPlanFeature(restaurant, 'loyaltyProgram');
    if (loyaltyRedeemPointsBody > 0 && loyaltyEnabled) {
      try {
        loyaltyRedeemCustomer = await resolveCustomer(restaurantId, {
          customerId: customerId || customerIdBody,
          phone: customerPhoneFinal,
        });
        if (loyaltyRedeemCustomer) {
          loyaltyRedeemPreview = previewRedeem(restaurant, loyaltyRedeemCustomer, loyaltyRedeemPointsBody, subtotalAfterDiscount);
          loyaltyRedeemAmount = loyaltyRedeemPreview.redeemAmount || 0;
        }
      } catch (e) {
        // insufficient balance / below min / raced → skip redeem, place at full price.
        loyaltyRedeemAmount = 0;
        loyaltyRedeemPreview = null;
      }
    }

    // Same rule as the counter punch: bill through computeSessionBill so order.total
    // is GST-inclusive from creation. Customer-placed orders (PWA, self-order QR,
    // kiosk) are frequently paid without ever passing through settle, so this was the
    // only chance to apply tax — a kiosk order used to be charged, and reported, net.
    // Loyalty redemption rides in as a flat manual discount so it reduces the taxable
    // base exactly as it does at settle. Delivery fee stays outside the taxable base.
    // Auto-applied preset charges ("Packaging 10%" on takeaway). Kiosk only for now:
    // the kiosk cart quotes them (kioskTotals.js), so the order matches what the
    // customer was shown. The phone app (self-order QR, online) adds its own totals
    // without them, so adding them there first needs that cart updated too.
    const intake = resolveIntake(req.body?.intake, { isCounter, isDelivery });
    const orderCharges = intake === 'kiosk' && isCounter
      ? autoPresetCharges(settings.charges, isTakeawayBody === true ? 'takeaway' : 'dine_in', subtotal)
      : [];

    const creationBill = computeSessionBill(
      loyaltyRedeemAmount > 0
        ? { manualDiscount: { discountType: 'fixed', value: loyaltyRedeemAmount } }
        : {},
      [{
        items: orderItems,
        ...(orderCharges.length ? { charges: orderCharges } : {}),
        ...(appliedOffer ? { appliedOffer } : {}),
        ...(appliedCombos?.length ? { appliedCombos } : {}),
      }],
      settings.gstRatePercent,
    );
    const total = creationBill.grandTotal + deliveryCharge;
    // Same canonical field as the punch above — offers, combos and any loyalty
    // redemption (which rides in as the manual discount) are all money forgone.
    const creationDiscount = Math.round(((creationBill.offerDiscountTotal || 0) + (creationBill.manualDiscountAmount || 0)) * 100) / 100;

    const isPwaApprovalOrder =
      restaurant.settings?.pwaOrderApproval === true &&
      !isDelivery &&
      !isRoomOrder &&
      !isCounter &&
      !!table &&
      !needsPrePay;

    let initialStatus;
    if (isRoomOrder) initialStatus = 'pending_approval';
    else if (needsPrePay) initialStatus = 'payment_pending';
    else if (isPwaApprovalOrder) initialStatus = 'pending_approval';
    else if (useRail) initialStatus = 'preparing';
    else initialStatus = 'received';

    const validOrderSources = ['direct', 'swiggy', 'zomato', 'other'];
    const orderSource = validOrderSources.includes(sourceBody) ? sourceBody : 'direct';

    const orderData = {
      restaurantId,
      orderType: isCounter ? 'counter' : isDelivery ? 'delivery' : 'dine_in',
      intake,
      ...(locationCheck ? { locationCheck } : {}),
      source: orderSource,
      tableId: table?._id,
      tableNumber: table?.tableNumber,
      tableLabel: table?.label || undefined,
      sessionId,
      customerId: customerId || undefined,
      customerName: customerNameFinal,
      customerPhone: customerPhoneFinal,
      isTakeaway: isCounter ? Boolean(isTakeawayBody) : false,
      items: orderItems,
      subtotal,
      deliveryCharge,
      total,
      discountAmount: creationDiscount,
      ...(orderCharges.length ? { charges: orderCharges, roundOff: creationBill.roundOff } : {}),
      ...(appliedOffer && { appliedOffer }),
      ...(appliedCombos && appliedCombos.length > 0 && { appliedCombos }),
      status: initialStatus,
      tableType: isCounter ? 'counter' : isRoomOrder ? 'room' : 'dine_in',
      // Customer-PWA punch: no POS till, so the area comes from the table only —
      // never a device lookup here. See resolveServiceArea's doc comment.
      serviceArea: table?.floorOrWing || undefined,
      estimatedTime,
      preparingAt: useRail ? new Date() : undefined,
      moodSelected: moodSelected ? String(moodSelected).trim().slice(0, 100) : undefined,
      customerNote: customerNoteSanitized,
      payment: {
        method: paymentMethod,
        status: paymentMethod === 'cash' ? 'pending' : 'pending',
        amount: Math.round(total * 100),
        currency: settings.currency || 'INR',
      },
    };
    if (useRail) {
      const waves = buildWaveProgress(orderItems, settings.kitchen);
      if (waves?.length) orderData.waveProgress = waves;
    }
    if (isDelivery && deliveryPayload) {
      orderData.delivery = {
        address: String(deliveryPayload.address).trim().slice(0, 300),
        landmark: deliveryPayload.landmark ? String(deliveryPayload.landmark).trim().slice(0, 100) : undefined,
        phone: deliveryPayload.phone ? String(deliveryPayload.phone).trim().slice(0, 20) : undefined,
        pinCode: deliveryPayload.pinCode ? String(deliveryPayload.pinCode).trim().slice(0, 10) : undefined,
        customerCoords:
          deliveryPayload.lat != null && deliveryPayload.lng != null
            ? [Number(deliveryPayload.lng), Number(deliveryPayload.lat)]
            : undefined,
        locationSource: deliveryValidation?.locationSource,
        distanceKm: deliveryValidation?.distanceKm,
        deliveryBufferMinutes: settings.deliveryBufferMinutes ?? 20,
        estimatedDeliveryMinutes: estimatedTime,
      };
    }
    // tokenNumber (daily "Order #") is now assigned for ALL order types in the
    // Order pre-save hook, business-day aware. (Was counter-only + raw-midnight here.)

    // Dine-in check numbering: a later round on an open session gets a suffixed number sharing the
    // session's check; the first round / standalone orders fall through to the base generator.
    // Safe: roundSeq is reserved atomically ($inc) + checkNumber is immutable once set, so a round's
    // suffixed orderNumber can never collide → never hits the base-regen E11000 retry.
    const roundNumbering = await reserveRoundNumbering(session);
    if (roundNumbering) {
      orderData.orderNumber = roundNumbering.orderNumber;
      orderData.checkNumber = roundNumbering.checkNumber;
      orderData.roundSeq = roundNumbering.roundSeq;
      // Later rounds inherit the bill's daily token (pre-save hook then skips) so the
      // whole table is ONE "Order #", not one per round. tokenMintedAt must come with it —
      // otherwise a round added after a rollover mid-bill would look like it's still on
      // the old business day (see resolveBillKeysInWindow / listOrders day-membership).
      if (roundNumbering.tokenNumber != null) orderData.tokenNumber = roundNumbering.tokenNumber;
      if (roundNumbering.tokenMintedAt != null) orderData.tokenMintedAt = roundNumbering.tokenMintedAt;
    }

    const order = new Order(orderData);
    await order.save();
    await clearBillPrintedAtBestEffort(order, 'createOrder');
    await finalizeFirstCheck(session, order); // first round → record the session's check number (in the returned order)

    // Loyalty redeem — deduct points now that the discounted order is persisted.
    // Best-effort: if the deduction fails after the order is saved, log but never
    // 500 (the customer already has their order at the reduced price).
    if (loyaltyRedeemPreview && loyaltyRedeemCustomer) {
      try {
        await commitRedeem({
          restaurant,
          customer: loyaltyRedeemCustomer,
          points: loyaltyRedeemPreview.points,
          orderId: order._id,
          performedBy: { role: 'customer' },
        });
      } catch (_redeemErr) {
        console.error('[createOrder] loyalty commitRedeem failed (order saved):', _redeemErr.message);
      }
    }

    const io = req.app.get('io');
    const isPending = order.status === 'pending_approval';
    // Emit the real-time signal BEFORE responding so the KDS / dashboard light up instantly.
    if (io) {
      if (isPending) {
        io.to(`restaurant:${restaurantId}`).emit('room:order_pending', order.toObject());
        if (isPwaApprovalOrder) io.to(`restaurant:${restaurantId}`).emit('order:pending_approval', order.toObject());
      } else if (!needsPrePay) {
        emitToBoards(io, restaurantId, 'order:new', order.toObject());
      }
    }

    // Respond NOW — the order is saved + the kitchen already has the socket event. Everything
    // below is a best-effort side-effect (stock, customer stats, notifications, receipt/KOT
    // print) that must NOT block the punch. Runs after the response so the counter stays snappy
    // even under a rush; failures are logged, never surfaced to the (already-served) client.
    res.status(201).json(order);

    // Exposed only so tests can `await res.punchSideEffects` before asserting stock/print/
    // notifications. Production never awaits it — it's fire-and-forget.
    res.punchSideEffects = (async () => {
      try {
        notifyRegisterClosedOnOrder(io, restaurantId).catch(() => {});
        if (appliedOffer?.offerId) {
          Offer.updateOne({ _id: appliedOffer.offerId }, { $inc: { usageCount: 1 } }).catch(() => {});
          recordRedemption({
            restaurantId, offer: appliedOffer, orderId: order._id,
            source: isDelivery ? 'delivery' : 'customer', customerPhone: order.customerPhone,
          }).catch(() => {});
        }
        for (const c of appliedCombos || []) {
          Offer.updateOne({ _id: c.offerId }, { $inc: { usageCount: 1 } }).catch(() => {});
        }
        // The per-dish counter is the LEGACY sold-out mechanism. It must keep
        // running for outlets still on legacy — removing it would stop their
        // dishes selling out, which is a live behaviour change and exactly what
        // this slice's flag gate exists to prevent. On v2 the rule engine owns
        // sold-out instead, so running both would be the two-owners bug.
        //
        // Non-fatal AT THIS CALL SITE by design. The v2 engine rethrows on
        // purpose, but here the order is already saved and the 201 already
        // sent, so letting the throw escape would cost this punch its receipt,
        // its KOT and its customer stats below. Catching hides nothing:
        // applyOrderStock writes a stock_apply_failed InventoryAlert BEFORE it
        // rethrows, so the durable record exists by the time we get here. The
        // decision belongs to each caller — orderRound.service.js must NOT
        // catch, because there the items have not reached the bill yet.
        try {
          if (!(await isInventoryV2(restaurantId))) {
            await deductItemStock(orderItems, restaurantId, io);
          }
          await routeOrderDeduction(order, restaurantId, { performedBy: req.user?.id });
        } catch (stockErr) {
          console.error('[punch] stock deduction failed (order already placed):', stockErr?.message);
        }
        if (order.customerId) {
          await Customer.updateOne(
            { _id: order.customerId },
            { $set: { lastOrderAt: order.createdAt, lastOrderId: order._id }, $inc: { orderCount: 1 } }
          );
        } else if (order.customerPhone) {
          // Kiosk / QR / customer-PWA: the name + number the customer typed now
          // reaches the Customers page, same as a POS punch. An order still
          // waiting for approval or prepayment saves the contact but is not
          // counted — it may never happen.
          await attributeOrderToCustomer(order, { countOrder: !isPending && order.status !== 'payment_pending' });
        }
        if (isPending) {
          await createNotification(io, {
            restaurantId, type: 'pwa_order',
            title: 'Order needs approval',
            body: `${order.orderNumber || ''} — ${order.tableNumber ? 'Table ' + order.tableNumber : order.orderType}`,
            severity: 'high', refType: 'order', refId: order._id,
            deepLink: `/orders?focus=${order._id}`,
            meta: { orderNumber: order.orderNumber, tableNumber: order.tableNumber },
          });
          // KOT + receipt are HELD — emitted on approve.
        } else if (!needsPrePay) {
          const type = orderNotificationType(order);
          await createNotification(io, {
            restaurantId, type,
            title: type === 'pwa_order' ? 'New PWA order' : 'Order punched',
            body: `${order.orderNumber || ''} — ${order.tableNumber ? 'Table ' + order.tableNumber : order.orderType}`,
            severity: type === 'pwa_order' ? 'high' : 'info',
            refType: 'order', refId: order._id,
            deepLink: `/orders?focus=${order._id}`,
            // Who punched it. Every session shows the alert, but the session signed
            // in as this user stays silent — they just pressed the button. Absent on
            // customer-placed orders, which must keep beeping for everyone.
            meta: { orderNumber: order.orderNumber, tableNumber: order.tableNumber, placedByUserId: req.user?.id ?? null },
          });
          // An app order always prints its kitchen ticket, and prints a bill
          // only if the outlet still wants one. The customer already has the
          // bill on their phone, so for a cafe the counter slip is paper nobody
          // picks up. Off by default — nothing changes for an outlet that has
          // not asked. Kiosk is NOT an app order here: that customer is at the
          // counter waiting for the slip.
          if (!shouldSkipAppBill(order, restaurant)) await printOrderReceipt(order, restaurant);
          await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
        }
      } catch (bgErr) {
        console.error('[punch] deferred side-effects failed for order', order?._id?.toString(), '—', bgErr?.message);
      }
    })();
    return;
  } catch (err) {
    next(err);
  }
}

/** Staff-only: create dine-in order for a table; starts session if none. */
export async function createManualOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const {
      tableId,
      items,
      orderType: orderTypeBody,
      isTakeaway: isTakeawayBody,
      customerName,
      customerPhone,
      delivery: deliveryBody,
      deliveryCharge: deliveryChargeBody,
      deviceId: deviceIdBody,
    } = req.body;

    // Validate customer contact when provided (format must be a real mobile / name).
    if (customerPhone != null && String(customerPhone).trim() && !isValidPhone(customerPhone)) {
      return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
    }
    if (customerName != null && String(customerName).trim() && !isValidCustomerName(customerName)) {
      return res.status(400).json({ error: 'Enter a valid name.' });
    }

    // Pay-&-punch inputs
    const skipKot = Boolean(req.body?.skipKot);
    let paymentMethodBody = req.body?.paymentMethod || null;
    let paymentSplitsBody = req.body?.paymentSplits || null;
    let manualDiscountBody = req.body?.manualDiscount || null;
    let offerIdBody = req.body?.offerId || null;
    let offerCodeBody = req.body?.offerCode || null;

    // Bogus / internal punch — whole order is free and NOT a sale.
    const internalBody = req.body?.internal;
    const isInternalPunch = internalBody?.isInternal === true;
    if (isInternalPunch) {
      const REASONS = ['staff_meal', 'complimentary', 'tasting', 'owner', 'remake'];
      if (!REASONS.includes(internalBody.reason)) return res.status(400).json({ error: 'A reason is required for a bogus punch' });
      if (!internalBody.staffId || !mongoose.Types.ObjectId.isValid(String(internalBody.staffId))) {
        return res.status(400).json({ error: 'A staff member is required for a bogus punch' });
      }
      // Internal punches are always free and already marked paid — make any
      // payment/offer/discount inputs the caller sent inert so the pay-&-punch
      // and offer-resolution blocks below never re-monetize the order.
      paymentMethodBody = null;
      paymentSplitsBody = null;
      manualDiscountBody = null;
      offerIdBody = null;
      offerCodeBody = null;
    }

    // Mutual exclusivity: offer + other discount at the same time is disallowed.
    if ((offerIdBody || offerCodeBody) && (manualDiscountBody || (req.body?.loyaltyRedeemPoints != null && Number(req.body.loyaltyRedeemPoints) > 0))) {
      return res.status(400).json({ error: 'Only one discount can be applied' });
    }

    // Optional B2B billing capture. Validate up-front so we never persist a
    // half-formed billing payload onto a freshly created order.
    const billingInput = req.body?.billing;
    let billingPayload = null;
    if (billingInput && (billingInput.isB2B || billingInput.gstin || billingInput.legalName)) {
      if (!isValidGstin(billingInput.gstin)) {
        return res.status(400).json({
          error: 'Invalid GSTIN format. Expected 15 chars: 2-digit state + 10-char PAN + entity code + Z + checksum.',
        });
      }
      if (!billingInput.legalName || typeof billingInput.legalName !== 'string' || !billingInput.legalName.trim()) {
        return res.status(400).json({ error: 'Legal name is required for B2B invoice.' });
      }
      billingPayload = {
        gstin: billingInput.gstin,
        legalName: billingInput.legalName.trim(),
        isB2B: true,
      };
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items (array) required' });
    }

    for (const line of items) {
      if (line.comboTemplateId && line.menuItemId) {
        return res.status(400).json({
          error: 'Build-your-combo lines must not include menuItemId; use comboSelections only.',
        });
      }
    }

    /**
     * Open items are narrower than the punch itself. requirePosPunch admits
     * supervisor, cashier and captain, but a field where you type your own price
     * is how a POS gets robbed — ring 500 of food as "Misc 50" and pocket the
     * rest. Owner and manager by default; an outlet that wants to widen it says
     * so in settings.fastPos.openItemRoles.
     */
    if (items.some((l) => l?.isOpenItem && !l?.menuItemId)) {
      const rOpen = await Restaurant.findById(restaurantId).select('settings.fastPos.openItemRoles').lean();
      const allowed = rOpen?.settings?.fastPos?.openItemRoles?.length
        ? rOpen.settings.fastPos.openItemRoles
        : ['owner', 'manager'];
      if (!allowed.includes(req.user?.role)) {
        return res.status(403).json({ error: 'Your role cannot add open items.' });
      }
    }

    // Bogus/internal punches are standalone — route them through the counter path so they never
    // create/join a TableSession or mark a dine-in table occupied, even when started from a table.
    const isDelivery = orderTypeBody === 'delivery';
    const isCounter = orderTypeBody === 'counter' || isInternalPunch;
    // Phase timing for the punch. Staff report "punching late" and there was no
    // way to tell which phase costs the time — the outlet's latency to the
    // server and the server's to Atlas are both invisible from a dev machine.
    // One line per punch, so a slow outlet can be read from the logs instead of
    // guessed at.
    const _t0 = Date.now();
    const _marks = [];
    const _mark = (name) => _marks.push(`${name}=${Date.now() - _t0}`);

    let table;
    if (isCounter || isDelivery) {
      table = await Table.findOne({ restaurantId, tableType: 'counter', isActive: true });
      if (!table) {
        table = await Table.create({ restaurantId, tableType: 'counter', tableNumber: 0, label: 'Counter Pickup', isActive: true, qrToken: `counter_${restaurantId}_${Date.now()}` });
      }
    } else {
      table = await Table.findOne({ _id: tableId, restaurantId, isActive: true });
      if (!table) {
        return res.status(400).json({ error: 'Valid tableId required' });
      }
    }

    _mark('table');
    const menuItemIds = items.filter((i) => !isBuildYourComboRequestLine(i)).map((i) => i.menuItemId).filter(Boolean);
    // Fetch the FULL restaurant once (superset of the slot/plan/settings fields used below)
    // in parallel with the menu — dedupes what used to be 3 separate Restaurant.findById round-trips.
    const [restaurantForSlot, menuItems] = await Promise.all([
      // PRINT_RESTAURANT_FIELDS covers everything the ESC/POS bill needs (incl.
      // owner.phone + paymentConfig.upiId, which this projection used to omit —
      // so the printed bill silently lost its UPI QR and phone number).
      // offlineDevices added here for resolveServiceArea's counter/delivery device
      // lookup — deliberately widening this existing projection instead of issuing
      // a second Restaurant.findById just for it.
      Restaurant.findById(restaurantId).select(`${PRINT_RESTAURANT_FIELDS} flags plan location segment offlineDevices`).lean(),
      menuItemIds.length
        ? MenuItem.find({
            _id: { $in: menuItemIds },
            restaurantId,
            ...(isInternalPunch ? {} : { isAvailable: true }), // bogus/internal punch: allow unavailable items
          }).lean()
        : Promise.resolve([]),
    ]);
    // Zone from the order's table (server-authoritative — no client-driven zone undercharge).
    // Dine-in AC table → 'ac'; counter/delivery/non-AC → null (base).
    const manualOrderZone = table?.isAc === true ? 'ac' : null;

    // Item pricing lives in orderItems.service.js so a Flash POS token round
    // ("continue order") prices items exactly like this punch. The menu fetched
    // in parallel above is passed straight through — no extra round-trip.
    let orderItems, subtotal, prepTimes;
    try {
      ({ orderItems, subtotal, prepTimes } = await buildOrderItems({
        restaurant: restaurantForSlot,
        restaurantId,
        items,
        menuItems,
        zone: manualOrderZone,
        allowUnavailable: isInternalPunch,
        actorId: req.user?.id,
      }));
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      throw e;
    }

    const restaurant = restaurantForSlot; // already fetched with the full field set above — no re-fetch
    // Trimmed customer from this punch — stamped onto the session so the bill, loyalty lookup
    // (getTableBill reads openSession.customerPhone) and settle sheet see the customer captured
    // in Fast POS, not just the order.
    const custNameForSession = customerName ? String(customerName).trim().slice(0, 100) : undefined;
    const custPhoneForSession = customerPhone ? String(customerPhone).trim().slice(0, 20) : undefined;
    let session = null;
    if (!isCounter && !isDelivery) {
      // Atomic findOneAndUpdate upsert — same helper createOrder (PWA punch) already
      // uses, and the same one this table's own concurrency test proves converges to
      // a single session. The plain find-then-create this replaced left a window
      // between the read and the write with nothing atomic tying them together; the
      // partial unique index caught most cases but not all, and let a genuine gap
      // surface as a second open session instead of a joined one.
      session = await upsertOpenSession({
        restaurantId,
        tableId: table._id,
        customerName: custNameForSession,
        customerPhone: custPhoneForSession,
      });
      // Fill the session customer from this punch only if it doesn't have one yet
      // (first-punch-with-a-customer wins; never overwrite an existing session customer).
      // upsertOpenSession only stamps the customer on insert, so a session opened
      // without one still needs this catch-up on a later punch.
      const custSet = {};
      if (custNameForSession && !session.customerName) custSet.customerName = custNameForSession;
      if (custPhoneForSession && !session.customerPhone) custSet.customerPhone = custPhoneForSession;
      if (Object.keys(custSet).length) {
        await TableSession.updateOne({ _id: session._id, restaurantId: session.restaurantId }, { $set: custSet });
        Object.assign(session, custSet);
      }
    }

    let deliveryFee = 0;
    let deliveryPayload;
    if (isDelivery) {
      const deliveryOn = restaurant?.settings?.deliveryEnabled === true || restaurant?.segment === 'cloud_kitchen';
      if (!deliveryOn || !hasPlanFeature(restaurant, 'delivery')) {
        return res.status(403).json({ error: 'Delivery is not available on this plan.' });
      }
      const addr = deliveryBody?.address ? String(deliveryBody.address).trim() : '';
      const pin = deliveryBody?.pinCode ? String(deliveryBody.pinCode).trim() : '';
      if (!addr) return res.status(400).json({ error: 'Delivery address is required.' });
      if (!/^\d{6}$/.test(pin)) return res.status(400).json({ error: 'A valid 6-digit pincode is required.' });
      if (deliveryBody?.phone && !isValidPhone(deliveryBody.phone)) {
        return res.status(400).json({ error: 'Enter a valid 10-digit delivery phone.' });
      }
      // A typed fee is used as typed — but only a sane one. It used to fall
      // through to the computed fee on a negative, silently, while the POS had
      // already shown the cashier `total − fee` (BUG-025). Refuse instead.
      const feeGiven = deliveryChargeBody !== undefined && deliveryChargeBody !== null && deliveryChargeBody !== '';
      const provided = Number(deliveryChargeBody);
      if (feeGiven && (!Number.isFinite(provided) || provided < 0)) {
        return res.status(400).json({ error: "Delivery fee can't be negative." });
      }
      if (feeGiven && provided > MAX_DELIVERY_FEE) {
        return res.status(400).json({ error: `Delivery fee can't be more than ₹${MAX_DELIVERY_FEE}.` });
      }
      if (feeGiven) {
        deliveryFee = Math.round(provided * 100) / 100;
      } else {
        const dv = await validateDeliverability(restaurant, pin, null);
        deliveryFee = dv.totalDeliveryFee || 0;
      }
      deliveryPayload = {
        address: addr,
        landmark: deliveryBody?.landmark ? String(deliveryBody.landmark).trim() : undefined,
        pinCode: pin,
        phone: deliveryBody?.phone ? String(deliveryBody.phone).trim() : undefined,
      };
    }

    // Cheap ETA now (no DB) so the punch responds fast; the accurate ETA is
    // computed off the critical path in res.punchSideEffects and patched via socket.
    const estimatedTime = quickETA(prepTimes);
    const manualRail = restaurant?.settings?.kitchen?.railModeEnabled === true;

    // Phase 3: assemble extra charges (auto-applied presets + ad-hoc), compute round-off.
    const orderTypeForCharge = isDelivery ? 'delivery' : (isCounter ? 'takeaway' : 'dine_in');
    const presetCharges = autoPresetCharges(restaurant.settings?.charges, orderTypeForCharge, subtotal);
    const adhocCharges = Array.isArray(req.body?.charges)
      ? req.body.charges
          .filter((c) => c && typeof c.name === 'string' && c.name.trim() && Number(c.amount) > 0)
          .map((c) => ({ name: c.name.trim(), amount: Number(c.amount), source: 'adhoc' }))
      : [];
    const orderCharges = [...presetCharges, ...adhocCharges];

    // Offer resolution — BEFORE order is created so 400 aborts cleanly.
    let manualAppliedOffer = undefined;
    if (offerIdBody || (offerCodeBody && String(offerCodeBody).trim())) {
      try {
        ({ appliedOffer: manualAppliedOffer } = await resolveAppliedOffer({
          restaurantId,
          offerId: offerIdBody,
          offerCode: offerCodeBody,
          items: orderItems.map((i) => ({ menuItemId: i.menuItemId, price: i.price, quantity: i.quantity })),
          subtotal,
        }));
      } catch (err) {
        if (err.status === 400) {
          return res.status(400).json({
            error: err.message,
            ...(err.missingComboItems && { missingComboItems: err.missingComboItems }),
          });
        }
        throw err;
      }
    }
    // Auto-combos: stackable, computed from the cart (independent of the single
    // manual appliedOffer slot).
    const { appliedCombos: manualAppliedCombos } =
      await resolveOrderCombos(
        restaurantId,
        orderItems.map((i) => ({ menuItemId: i.menuItemId, price: i.price, quantity: i.quantity })),
        manualAppliedOffer?.offerId || null,
      );
    // Bill the punch through the SAME engine settle/void/add-round already use, so
    // order.total carries GST from the moment the order exists. It used to be stored
    // pre-tax and only became GST-inclusive if something later re-billed it — so the
    // Orders page, the summary revenue and every analytics rollup (all of which read
    // order.total) showed a pre-tax figure while the printed slip showed CGST/SGST.
    // Delivery fee stays outside the taxable base, exactly as before.
    const punchBill = computeSessionBill(
      {},
      [{
        items: orderItems,
        charges: orderCharges,
        ...(manualAppliedOffer ? { appliedOffer: manualAppliedOffer } : {}),
        ...(manualAppliedCombos?.length ? { appliedCombos: manualAppliedCombos } : {}),
      }],
      restaurant.settings?.gstRatePercent,
    );
    const roundOff = punchBill.roundOff;
    const finalTotal = punchBill.grandTotal + deliveryFee;
    // discountAmount is the canonical "money forgone" field every report reads
    // (see utils/discountBreakdown.js). Settle wrote it; creation did not, so an
    // order discounted by a combo at punch looked undiscounted until it settled.
    const punchDiscount = Math.round(((punchBill.offerDiscountTotal || 0) + (punchBill.manualDiscountAmount || 0)) * 100) / 100;

    const orderData = {
      restaurantId,
      orderType: isDelivery ? 'delivery' : (isCounter ? 'counter' : 'dine_in'),
      tableId: table._id,
      tableNumber: table.tableNumber,
      tableLabel: table.label || undefined,
      sessionId: session?._id || undefined,
      tableType: (isCounter || isDelivery) ? 'counter' : table.tableType || 'dine_in',
      serviceArea: resolveServiceArea({
        table,
        deviceId: deviceIdBody ? String(deviceIdBody).slice(0, 100) : '',
        restaurant,
        isCounterOrDelivery: isCounter || isDelivery,
      }),
      isTakeaway: isCounter ? Boolean(isTakeawayBody) : false,
      // Who punched it — the "Cashier:" line on the classic bill has always read
      // this field defensively and printed blank, because nothing ever set it.
      // Snapshotted at punch time, not looked up at print time: a captain who
      // renames themselves (or leaves) tomorrow must not rewrite who rang a
      // bill that already printed.
      billedByName: req.user?.name || undefined,
      // Only a real id: an order must never fail to punch over who-told-whom.
      punchedBy: mongoose.isValidObjectId(req.user?.id) ? req.user.id : undefined,
      customerName: customerName ? String(customerName).trim().slice(0, 100) : undefined,
      customerPhone: customerPhone ? String(customerPhone).trim().slice(0, 20) : undefined,
      items: orderItems,
      subtotal,
      deliveryCharge: deliveryFee,
      ...(deliveryPayload ? { delivery: deliveryPayload } : {}),
      total: finalTotal,
      discountAmount: punchDiscount,
      ...(isInternalPunch ? { total: 0, subtotal: 0, discountAmount: 0, paymentMethod: null } : {}),
      charges: orderCharges,
      roundOff,
      ...(manualAppliedOffer && { appliedOffer: manualAppliedOffer }),
      ...(manualAppliedCombos && manualAppliedCombos.length > 0 && { appliedCombos: manualAppliedCombos }),
      status: manualRail ? 'preparing' : 'received',
      preparingAt: manualRail ? new Date() : undefined,
      estimatedTime,
      billing: billingPayload || { gstin: null, legalName: null, isB2B: false },
    };
    if (manualRail) {
      const waves = buildWaveProgress(orderItems, restaurant.settings.kitchen);
      if (waves?.length) orderData.waveProgress = waves;
    }
    // tokenNumber (daily "Order #") is now assigned for ALL order types in the
    // Order pre-save hook, business-day aware. (Was counter-only + raw-midnight here.)

    // Dine-in check numbering: a later round on an open session gets a suffixed number sharing the
    // session's check; the first round / standalone orders fall through to the base generator.
    // Safe: roundSeq is reserved atomically ($inc) + checkNumber is immutable once set, so a round's
    // suffixed orderNumber can never collide → never hits the base-regen E11000 retry.
    const roundNumbering = await reserveRoundNumbering(session);
    if (roundNumbering) {
      orderData.orderNumber = roundNumbering.orderNumber;
      orderData.checkNumber = roundNumbering.checkNumber;
      orderData.roundSeq = roundNumbering.roundSeq;
      // Later rounds inherit the bill's daily token (pre-save hook then skips) so the
      // whole table is ONE "Order #", not one per round. tokenMintedAt must come with it —
      // otherwise a round added after a rollover mid-bill would look like it's still on
      // the old business day (see resolveBillKeysInWindow / listOrders day-membership).
      if (roundNumbering.tokenNumber != null) orderData.tokenNumber = roundNumbering.tokenNumber;
      if (roundNumbering.tokenMintedAt != null) orderData.tokenMintedAt = roundNumbering.tokenMintedAt;
    }

    // Offline replay: use the device's leased numbers + stamp the idempotency key.
    // The (restaurantId, offline.clientOpId) unique index makes a re-sent op fail on
    // save (E11000) so it can never double-create.
    if (req._offlineReplay && req.body?._offline) {
      const off = req.body._offline;
      // orderNumber and tokenNumber are NOT taken from the device: it left them alone so
      // the pre-save hook assigns both from the live sequence here. The device's own
      // label for this order ("A-3") is kept as provenance — it is what printed on the
      // offline KOT, so it has to stay findable.
      orderData.offline = {
        clientOpId: off.clientOpId,
        deviceId: off.deviceId,
        ref: off.ref,
        origin: 'offline_device',
      };
      if (off.clientTs) orderData.placedAt = new Date(off.clientTs);
    }

    // Persisted, not just used to gate the print below: the kitchen-view reads
    // (listOrders view=kitchen, getKdsPlan) filter on it (#313).
    if (skipKot) orderData.kotSkipped = true;

    const order = new Order(orderData);
    if (isInternalPunch) {
      const { menuValue, costValue } = await computeInternalValues(orderItems, restaurantId);
      order.internal = {
        isInternal: true,
        reason: internalBody.reason,
        staffId: internalBody.staffId,
        staffName: String(internalBody.staffName || '').slice(0, 80),
        menuValue, costValue,
      };
      order.payment = order.payment || {};
      order.payment.status = 'paid';
      order.payment.method = 'cash'; // enum-safe placeholder; total is 0
      order.markModified('internal');
      order.markModified('payment');
    }
    await order.save();
    _mark('save');
    await clearBillPrintedAtBestEffort(order, 'createManualOrder');
    await finalizeFirstCheck(session, order); // first round → record the session's check number

    // A LATER round joins a bill that already exists, and GST is charged once over
    // the whole session — so redistribute across every round. Skipped for a first
    // round (nothing to share with) to keep the common punch off this extra query.
    if (order.sessionId && roundNumbering && roundNumbering.roundSeq > 1) {
      await resyncSessionOrderTotals(restaurantId, order.sessionId, restaurant.settings?.gstRatePercent);
      const fresh = await Order.findById(order._id).select('total discountAmount').lean();
      if (fresh) { order.total = fresh.total; order.discountAmount = fresh.discountAmount; }
    }

    // Customer attribution — a name + number entered in Fast POS lands on the
    // Customers page with order count + spend, independent of loyalty. Best-effort.
    if (!isInternalPunch && order.customerPhone) {
      await attributeOrderToCustomer(order);
    }

    notifyRegisterClosedOnOrder(req.app.get('io'), restaurantId).catch(() => {}); // nudge to open drawer if none is running

    // Best-effort: bump usageCount after successful save (mirrors createOrder).
    if (manualAppliedOffer?.offerId) {
      Offer.updateOne({ _id: manualAppliedOffer.offerId }, { $inc: { usageCount: 1 } }).catch(() => {});
      recordRedemption({
        restaurantId,
        offer: manualAppliedOffer,
        orderId: order._id,
        source: 'counter',
        customerPhone: order.customerPhone,
      }).catch(() => {});
    }
    for (const c of manualAppliedCombos || []) {
      Offer.updateOne({ _id: c.offerId }, { $inc: { usageCount: 1 } }).catch(() => {});
    }

    // Emit NOW so the KDS / other devices reflect the order immediately. Stock
    // deduction, the notification and the accurate ETA are deferred below (they
    // must not block the punch response — see res.punchSideEffects).
    const io = req.app.get('io');
    if (io) {
      emitToBoards(io, restaurantId, 'order:new', order.toObject());
    }

    // -----------------------------------------------------------------------
    // Pay-&-punch: if a payment method or splits were supplied, record payment
    // and compute the grand total (mirrors the markBillDone pattern).
    // -----------------------------------------------------------------------
    const SPLIT_METHODS = ['cash', 'upi', 'card', 'online', 'manual'];
    const hasPayment =
      (paymentMethodBody && SPLIT_METHODS.includes(paymentMethodBody)) ||
      (Array.isArray(paymentSplitsBody) && paymentSplitsBody.length > 0);

    let paid = false;
    let paidGrandTotal = 0;
    if (hasPayment) {
      // ---------- Loyalty redeem (before bill compute) ----------
      const loyaltyEnabledManual =
        restaurant?.settings?.loyalty?.enabled === true &&
        hasPlanFeature(restaurant, 'loyaltyProgram');
      const loyaltyRedeemPointsManual = req.body?.loyaltyRedeemPoints != null
        ? Math.floor(Number(req.body.loyaltyRedeemPoints))
        : 0;
      let loyaltyCustomerManual = null;
      let loyaltyPreviewManual = null;
      const performedByManual = { userId: req.user?.id, name: req.user?.name, role: req.user?.role };

      if (loyaltyRedeemPointsManual > 0 && loyaltyEnabledManual) {
        loyaltyCustomerManual = await resolveCustomer(restaurantId, {
          customerId: order.customerId,
          phone: order.customerPhone,
        });
        if (loyaltyCustomerManual) {
          try {
            loyaltyPreviewManual = previewRedeem(restaurant, loyaltyCustomerManual, loyaltyRedeemPointsManual, subtotal);
          } catch (previewErr) {
            if (previewErr.status === 400) {
              return res.status(400).json({ error: previewErr.message });
            }
            throw previewErr;
          }
          // Inject loyalty discount so computeSessionBill reduces the grandTotal.
          order.manualDiscount = {
            name: 'Loyalty redemption',
            discountType: 'fixed',
            type: 'fixed',
            value: loyaltyPreviewManual.redeemAmount,
            amount: loyaltyPreviewManual.redeemAmount,
          };
        }
      }
      // ---------- End loyalty redeem setup ----------

      // Apply manual discount to the order before computing the bill total.
      // (Only when no loyalty discount was set above.)
      if (manualDiscountBody && !loyaltyPreviewManual) {
        order.manualDiscount = {
          name: manualDiscountBody.name,
          // Presets arrive as 'flat'/'percent' — normalize or the schema enum
          // rejects the save and the bill math applies ₹0.
          discountType: normalizeDiscountType(manualDiscountBody.type || manualDiscountBody.discountType),
          value: Number(manualDiscountBody.value) || 0,
          maxAmount: manualDiscountBody.maxAmount != null ? Number(manualDiscountBody.maxAmount) : undefined,
        };
      }

      // Build a minimal session-like object so computeSessionBill can resolve
      // the manualDiscount field (it reads session?.manualDiscount).
      const sessionProxy = order.manualDiscount ? { manualDiscount: order.manualDiscount } : {};
      const gstRate = restaurant.settings?.gstRatePercent;
      // computeSessionBill expects an array of orders with .items and .charges.
      const { grandTotal, manualDiscountAmount, offerDiscountTotal, roundOff: paidRoundOff } = computeSessionBill(sessionProxy, [order.toObject()], gstRate);

      // Persist the discounted total + discount onto the order (see settleCounterOrder):
      // order.total is what the Orders list / drawer / analytics read.
      order.total = grandTotal;
      order.roundOff = paidRoundOff;
      order.discountAmount = Math.round(((manualDiscountAmount || 0) + (offerDiscountTotal || 0)) * 100) / 100;
      if (order.manualDiscount && manualDiscountAmount > 0) {
        order.manualDiscount.amount = manualDiscountAmount;
        order.markModified('manualDiscount');
      }

      // Parse splits (mirrors normalizeBillPaymentSplits in table.controller.js).
      let splits;
      if (Array.isArray(paymentSplitsBody) && paymentSplitsBody.length > 0) {
        splits = paymentSplitsBody
          .filter((r) => SPLIT_METHODS.includes(r?.method) && Number(r?.amount) > 0)
          .map((r) => ({ method: r.method, amount: Math.round(Number(r.amount) * 100) / 100 }));
      } else {
        splits = [{ method: paymentMethodBody, amount: grandTotal }];
      }

      const primaryMethod = splits.length > 1 ? 'manual' : splits[0].method;

      order.payment = order.payment || {};
      order.payment.status = 'paid';
      // Order.payment.method enum: cash | razorpay | cashfree | phonepe | paytm | manual.
      // Map upi/card/online to 'manual' since those aren't in the payment.method enum.
      const PAYMENT_METHOD_ENUM = ['cash', 'razorpay', 'cashfree', 'phonepe', 'paytm', 'manual'];
      order.payment.method = PAYMENT_METHOD_ENUM.includes(primaryMethod) ? primaryMethod : 'manual';
      order.payment.paidAt = new Date();
      order.payment.amount = grandTotal;
      order.payment.split = splits;
      // Top-level paymentMethod field supports cash/upi/card/online/manual.
      order.paymentMethod = primaryMethod;
      order.markModified('payment');
      await order.save();
      paid = true;
      paidGrandTotal = grandTotal;

      // ---------- Loyalty post-save: commit redeem then earn ----------
      if (loyaltyEnabledManual) {
        if (loyaltyPreviewManual && loyaltyCustomerManual) {
          try {
            await commitRedeem({
              restaurant,
              customer: loyaltyCustomerManual,
              points: loyaltyPreviewManual.points,
              orderId: order._id,
              performedBy: performedByManual,
            });
          } catch (_redeemErr) {
            // best-effort: if commit fails after order is saved paid, log but do not 500
            console.error('[createManualOrder] loyalty commitRedeem failed (order already saved paid):', _redeemErr.message);
          }
        }
        if (!loyaltyCustomerManual && (order.customerId || order.customerPhone)) {
          loyaltyCustomerManual = await resolveCustomer(restaurantId, {
            customerId: order.customerId,
            phone: order.customerPhone,
          }).catch(() => null);
        }
        try {
          await creditLoyaltyPoints({
            restaurant,
            customer: loyaltyCustomerManual,
            amount: paidGrandTotal,
            orderId: order._id,
            performedBy: performedByManual,
          });
        } catch (_earnErr) {
          // best-effort
        }
      }
      // ---------- End loyalty ----------
    }

    // -----------------------------------------------------------------------
    // KOT: print unless disabled or explicitly skipped by the caller.
    // For counter orders, printForTakeaway must be true (default) and skipKot
    // must be false.
    // -----------------------------------------------------------------------
    // skipKot is a PER-ORDER choice and applies to every channel. It used to sit
    // inside the counter arm, so a table punch silently ignored it: with
    // `!isCounter` short-circuiting the whole clause true, the flag was never
    // read. A captain ringing in something the kitchen is already making —
    // a repeat roti, an item carried over from a verbal order — had no way to
    // stop a duplicate ticket.
    const printKot =
      restaurant.settings?.kot?.enabled !== false &&
      !skipKot &&
      (!isCounter || restaurant.settings?.kot?.printForTakeaway !== false);

    // kotResult.reason === 'print_failed' means every routed printer genuinely
    // failed (queuePrintJob threw for each one) — not a deliberate skip like
    // disabled/no_printer/no_items, which are legitimate no-ops. printOrderKOT
    // is deliberately silent on failure (never blocks the punch), which used to
    // mean a punch could save with an empty kitchen and nothing anywhere said
    // so — the food just never came. Surfaced in the response so the punching
    // screen can tell the captain immediately instead of the kitchen finding
    // out from a customer. Live incident: Jalaram, 2026-09-10, 4 tables.
    let kotPrintFailed = false;
    if (printKot) {
      const kotResult = await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
      kotPrintFailed = kotResult?.printed === false && kotResult?.reason === 'print_failed';
    }

    // Bill / token-slip printing is deferred into res.punchSideEffects below —
    // it must not block the punch response the same way KOT is allowed to
    // (KOT stays synchronous only because kotPrintFailed needs to ride the
    // response body itself; the bill has no such requirement). Each queuePrintJob
    // call is a Mongo write plus a Socket.IO room lookup (a Redis round-trip in
    // cluster mode) — awaiting it here was adding a full print-queue cycle to
    // every paid counter punch for no reason the response body needed.
    const wantsBillPrint = paid && req.body?.print !== false;
    const wantsTokenSlipPrint = isCounter && !paid && req.body?.print !== false;

    const wantsEbill = Boolean(paid && req.body?.sendEbill);

    _mark('print');
    _mark('total');
    // Logged only when it is worth knowing; a fast punch needs no line.
    if (Date.now() - _t0 >= PUNCH_SLOW_MS) {
      console.warn(`[punch] slow ${order.orderNumber} ${_marks.join(' ')} items=${orderItems.length} type=${order.orderType}`);
    }
    if (kotPrintFailed) {
      const body = order.toObject ? order.toObject() : { ...order };
      body.kotPrintFailed = true;
      res.status(201).json(body);
    } else {
      res.status(201).json(order);
    }

    // Deferred, fire-and-forget — must NOT block the punch response. Stock
    // deduction (recomputeAvailability), the notification, and the accurate ETA
    // run here. Exposed so tests can `await res.punchSideEffects`; production
    // never awaits it.
    res.punchSideEffects = (async () => {
      try {
        // The per-dish counter is the LEGACY sold-out mechanism. It must keep
        // running for outlets still on legacy — removing it would stop their
        // dishes selling out, which is a live behaviour change and exactly what
        // this slice's flag gate exists to prevent. On v2 the rule engine owns
        // sold-out instead, so running both would be the two-owners bug.
        //
        // Non-fatal AT THIS CALL SITE by design — same reasoning as createOrder:
        // the order is saved and the 201 is out, so a stock failure must not
        // swallow the notification, the ETA refine and the e-bill below. (KOT
        // already printed synchronously before the response — see kotPrintFailed
        // above — so only the bill/token-slip print below is deferred here.)
        // applyOrderStock raises a stock_apply_failed InventoryAlert before it
        // rethrows, so nothing is hidden by catching; callers that must abort on
        // a stock failure (orderRound.service.js) do not catch.
        try {
          if (wantsBillPrint) await printOrderReceipt(order, restaurant);
          if (wantsTokenSlipPrint) await printTokenSlip(order, restaurant);
        } catch (printErr) {
          console.error('[punch] manual bill/token-slip print failed (order already placed):', printErr?.message);
        }
        try {
          if (!(await isInventoryV2(restaurantId))) {
            await deductItemStock(orderItems, restaurantId, io);
          }
          await routeOrderDeduction(order, restaurantId, { performedBy: req.user?.id });
        } catch (stockErr) {
          console.error('[punch] manual stock deduction failed (order already placed):', stockErr?.message);
        }
        try {
          const type = orderNotificationType(order, { staffPunch: true }); // POS punch — never a "PWA order"
          await createNotification(io, {
            restaurantId, type,
            title: type === 'pwa_order' ? 'New PWA order' : 'Order punched',
            body: `${order.orderNumber || ''} — ${order.tableNumber ? 'Table ' + order.tableNumber : order.orderType}`,
            severity: type === 'pwa_order' ? 'high' : 'info',
            refType: 'order', refId: order._id,
            deepLink: `/orders?focus=${order._id}`,
            // Who punched it. Every session shows the alert, but the session signed
            // in as this user stays silent — they just pressed the button. Absent on
            // customer-placed orders, which must keep beeping for everyone.
            meta: { orderNumber: order.orderNumber, tableNumber: order.tableNumber, placedByUserId: req.user?.id ?? null },
          });
        } catch (e) { console.error('[notif] manual order create', e); }
        try {
          const realETA = await calculateETA(restaurantId, prepTimes);
          if (realETA != null && realETA !== estimatedTime) {
            await Order.updateOne({ _id: order._id, restaurantId: order.restaurantId }, { $set: { estimatedTime: realETA } });
            emitToBoards(io, restaurantId, 'order:updated', { ...order.toObject(), estimatedTime: realETA });
          }
        } catch { /* ETA refine is best-effort */ }
        // Fast POS e-bill: build the invoice PDF and WhatsApp it. Deferred here so
        // the (heavy) PDFKit render never blocks the punch response — the order is
        // already placed, so nothing here can fail it.
        if (wantsEbill && order.customerPhone && restaurant?.settings?.whatsapp?.ebillEnabled) {
          try {
            const pdf = await buildOrderInvoiceBuffer(order, restaurant, restaurant.settings?.gstRatePercent);
            // Customer handed over their number at the counter and asked for the e-bill → record consent.
            await setConsent(restaurantId, order.customerPhone, 'in', 'fast_pos');
            sendEbillWhatsApp({ restaurant, customerPhone: order.customerPhone, pdfBuffer: pdf, invoiceNumber: order.orderNumber, total: order.total })
              .catch((e) => console.error('[createManualOrder] e-bill whatsapp failed:', e.message));
          } catch (e) {
            console.error('[createManualOrder] e-bill build failed (order already placed):', e.message);
          }
        }
      } catch (bgErr) {
        console.error('[punch] manual deferred side-effects failed for', order?._id?.toString(), '—', bgErr?.message);
      }
    })();
    return;
  } catch (err) {
    next(err);
  }
}

/** Kitchen taps "Done" on a wave — marks it done_cooking. Auto-fire cron handles the rest. */
export async function markWaveDone(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const { courseOrder } = req.body;
    if (courseOrder == null) {
      return res.status(400).json({ error: 'courseOrder is required' });
    }
    const versionProvided = req.body.version != null;
    const waveFilter = { _id: orderId, restaurantId };
    if (versionProvided) waveFilter.version = req.body.version;
    const order = await Order.findOne(waveFilter);
    if (!order && versionProvided) {
      return res.status(409).json({ error: 'Order was updated by another user', stale: true });
    }
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!order.waveProgress?.length) {
      return res.status(400).json({ error: 'Order has no wave progress (rail mode not active)' });
    }
    const wave = order.waveProgress.find((w) => w.courseOrder === Number(courseOrder) && w.status === 'active');
    if (!wave) {
      return res.status(400).json({ error: 'No active wave found for this courseOrder' });
    }
    wave.status = 'done_cooking';
    wave.completedAt = new Date();
    order.markModified('waveProgress');
    if (versionProvided) order.version = (order.version || 0) + 1;
    await order.save();

    const io = req.app.get('io');
    await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);

    const label = COURSE_LABELS[Number(courseOrder)] || 'food';
    const pushCtx = await getOrderPushContext(order);
    sendPushForOrder(order._id, `${label} ready!`, `Your ${label.toLowerCase()} is almost at your table!`, pushCtx)
      .catch((err) => console.error('[push]', err.message));

    res.json(order);
  } catch (err) {
    next(err);
  }
}

/** Mark wave done for multiple orders (batch). Used by KDS batch cards. */
export async function markWaveDoneBatch(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderIds, courseOrder } = req.body;
    if (!Array.isArray(orderIds) || !orderIds.length || courseOrder == null) {
      return res.status(400).json({ error: 'orderIds (array) and courseOrder required' });
    }
    const orders = await Order.find({ _id: { $in: orderIds }, restaurantId });
    const now = new Date();
    const io = req.app.get('io');
    const results = [];
    for (const order of orders) {
      if (!order.waveProgress?.length) continue;
      const wave = order.waveProgress.find((w) => w.courseOrder === Number(courseOrder) && w.status === 'active');
      if (!wave) continue;
      wave.status = 'done_cooking';
      wave.completedAt = now;
      order.markModified('waveProgress');
      await order.save();
      results.push(order._id);
      await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);
      const label = COURSE_LABELS[Number(courseOrder)] || 'food';
      const pushCtx = await getOrderPushContext(order);
      sendPushForOrder(order._id, `${label} ready!`, `Your ${label.toLowerCase()} is almost at your table!`, pushCtx)
        .catch((err) => console.error('[push]', err.message));
    }
    res.json({ updated: results.length, orderIds: results });
  } catch (err) {
    next(err);
  }
}

/** Cafe KDS: mark specific line items as prepared. When all items in an order are prepared, set status to ready. */
export async function markCafeItemsDone(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { entries } = req.body;
    if (!Array.isArray(entries) || entries.length === 0) {
      return res.status(400).json({ error: 'entries (array of { orderId, itemIndex, quantity }) required' });
    }
    const orderIds = [...new Set(entries.map((e) => e.orderId))];
    const orders = await Order.find({ _id: { $in: orderIds }, restaurantId });
    const orderMap = new Map(orders.map((o) => [o._id.toString(), o]));
    const io = req.app.get('io');
    const readyOrderIds = [];

    for (const { orderId, itemIndex, quantity } of entries) {
      const order = orderMap.get(orderId?.toString());
      if (!order || itemIndex == null) continue;
      const item = order.items?.[itemIndex];
      if (!item) continue;
      const qty = Math.min(Number(quantity) || 1, item.quantity - (item.preparedQty || 0));
      if (qty <= 0) continue;
      item.preparedQty = (item.preparedQty || 0) + qty;
      order.markModified('items');
    }

    for (const order of orders) {
      const allPrepared = (order.items || []).every(
        (it) => (it.preparedQty || 0) >= (it.quantity || 1)
      );
      if (allPrepared && order.status !== 'ready' && order.status !== 'served' && order.status !== 'delivered') {
        order.status = 'ready';
        readyOrderIds.push(order._id);
      }
      await order.save();
      await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);
    }

    for (const orderId of readyOrderIds) {
      const order = orderMap.get(orderId.toString());
      if (order) {
        const pushCtx = await getOrderPushContext(order);
        sendPushForOrder(order._id, 'Order ready!', 'Your order is ready for pickup.', pushCtx)
          .catch((err) => console.error('[push]', err.message));
        // Same signal as PATCH /status (#265): the dashboard's ready alerts listen
        // for order:ready, and the cafe board's DONE ALL never sent it.
        if (io) io.to(`restaurant:${restaurantId}`).emit('order:ready', order.toObject ? order.toObject() : order);
        import('../services/voice/dialog/readyNotice.js')
          .then(({ announceReady }) => announceReady(order, { readyBy: req.user?.id }))
          .catch(() => {});
      }
    }

    res.json({ updated: orders.length, readyOrderIds });
  } catch (err) {
    next(err);
  }
}

export async function markItemsServed(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { entries } = req.body;
    if (!Array.isArray(entries) || entries.length === 0) {
      return res.status(400).json({ error: 'entries (array of { orderId, itemIndex }) required' });
    }
    const orderIds = [...new Set(entries.map((e) => e.orderId))];
    const orders = await Order.find({ _id: { $in: orderIds }, restaurantId });
    const orderMap = new Map(orders.map((o) => [o._id.toString(), o]));
    const io = req.app.get('io');
    const now = new Date();
    const servedOrderIds = [];

    for (const { orderId, itemIndex } of entries) {
      const order = orderMap.get(orderId?.toString());
      if (!order || itemIndex == null) continue;
      const item = order.items?.[itemIndex];
      if (!item || item.billAdjustment?.voided) continue;
      if (!item.served) { item.served = true; item.servedAt = now; order.markModified('items'); }
    }

    for (const order of orders) {
      const liveItems = (order.items || []).filter((it) => !it.billAdjustment?.voided);
      const allServed = liveItems.length > 0 && liveItems.every((it) => it.served);
      if (allServed && !['served', 'delivered', 'cancelled'].includes(order.status)) {
        order.status = 'served';
        order.servedAt = now;
        servedOrderIds.push(order._id);
      }
      await order.save();
      await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);
    }

    res.json({ updated: orders.length, servedOrderIds });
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

  const enriched = {
    ...order,
    guestWaitingMinutes: order.orderType === 'dine_in' ? guestWaitingMinutes : undefined,
    priorityLabel,
    isSimpleOrder,
  };

  if (order.waveProgress?.length) {
    const waves = order.waveProgress.map((w) => {
      const waveItems = (order.items || []).filter((it) => (it.courseOrder || 3) === w.courseOrder);
      return {
        ...w,
        courseLabel: COURSE_LABELS[w.courseOrder] || `Course ${w.courseOrder}`,
        items: waveItems,
        waitMinutes: w.firedAt ? Math.floor((now - new Date(w.firedAt).getTime()) / 60000) : guestWaitingMinutes,
      };
    });
    enriched.waves = waves;
    enriched.activeWave = waves.find((w) => w.status === 'active') || null;
  }

  return enriched;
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

/** Rail-mode priority: wait time, course order, overdue bonus, table continuity. */
function sortOrdersByRailPriority(orders) {
  const now = Date.now();
  const activeTableNumbers = new Set();
  for (const o of orders) {
    if (o.waveProgress?.some((w) => w.status === 'active')) {
      activeTableNumbers.add(o.tableNumber);
    }
  }
  return [...orders].sort((a, b) => {
    const scoreA = computeRailScore(a, now, activeTableNumbers);
    const scoreB = computeRailScore(b, now, activeTableNumbers);
    return scoreB - scoreA;
  });
}

function computeRailScore(order, now, activeTableNumbers) {
  const created = new Date(order.createdAt).getTime();
  const waitMinutes = Math.floor((now - created) / 60000);
  const readyAt = getExpectedReadyAt(order);
  const isOverdue = readyAt <= now && order.status !== 'ready' && order.status !== 'served' && order.status !== 'delivered';
  const activeWave = order.waveProgress?.find((w) => w.status === 'active');
  const courseOrder = activeWave?.courseOrder || 3;
  const sameTableBonus = activeTableNumbers.has(order.tableNumber) ? 20 : 0;
  return (waitMinutes * 10) - (courseOrder * 5) + (isOverdue ? 100 : 0) + sameTableBonus;
}

const CAFE_MAKE_NEXT_SINGLES_CAP = 8;

// The unified-KDS client never sends `limit`/`skip` — there is no pager on that board,
// only a server-side ready-clear. Without this, the default page size (25) would drop
// tickets past #25 off a busy store's board, silently, with no symptom but a missing card.
const UNIFIED_KDS_BOARD_CAP = 200;

/**
 * Build cafe "Make Next" view: batch identical items across orders, then single-order cards, then queued.
 * Only includes items where preparedQty < quantity. Used when segment === 'cafe' or settings.kitchen.cafeMode.
 */
export function buildCafeMakeNext(orders, opts = {}) {
  // Pooling identical items across orders suits a drinks counter and actively
  // hurts a kitchen that plates a ticket together, so the owner can switch it off
  // (settings.kitchen.batchItems). Default ON: that is what every counter does
  // today, and an unset value must not change a live board.
  const batchItems = opts.batchItems !== false;
  const preparingOrders = orders.filter(
    (o) => (o.status === 'received' || o.status === 'preparing') && !o.waveProgress?.length
  );

  // 15-minute batch window: only batch items from orders within 15 min of newest
  const BATCH_WINDOW_MS = 15 * 60 * 1000;
  const newestCreatedAt = preparingOrders.length > 0
    ? Math.max(...preparingOrders.map((o) => new Date(o.createdAt).getTime()))
    : Date.now();
  const batchCutoff = new Date(newestCreatedAt - BATCH_WINDOW_MS);
  const batchEligible = new Set(
    preparingOrders.filter((o) => new Date(o.createdAt) >= batchCutoff).map((o) => o._id.toString())
  );

  const readyOrders = orders.filter((o) => o.status === 'ready' || o.status === 'served' || o.status === 'delivered');
  const doneToday = readyOrders.length;

  const entriesByKey = new Map();
  const orderIdToUnpreparedEntries = new Map();
  // Already-prepared lines, per order — shown on the ticket's own card so a
  // tick doesn't just make the row vanish. These NEVER feed entriesByKey /
  // batches: pooling a drink that's already made would tell the barista to
  // make it twice.
  const orderIdToMadeEntries = new Map();

  for (const order of preparingOrders) {
    const items = order.items || [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const qty = item.quantity || 1;
      const prepared = item.preparedQty || 0;

      if (prepared > 0) {
        const madeEntry = {
          orderId: order._id,
          orderNumber: order.orderNumber,
          itemIndex: i,
          quantity: Math.min(prepared, qty),
          name: item.name,
          variantLabel: item.variantLabel,
          variantKey: item.variantKey,
          menuItemId: item.menuItemId,
          instructions: item.instructions,
        };
        if (!orderIdToMadeEntries.has(order._id)) orderIdToMadeEntries.set(order._id, []);
        orderIdToMadeEntries.get(order._id).push(madeEntry);
      }

      if (prepared >= qty) continue;

      const key = `${item.menuItemId}_${item.variantKey || ''}`;
      const entry = {
        orderId: order._id,
        orderNumber: order.orderNumber,
        itemIndex: i,
        quantity: qty - prepared,
        name: item.name,
        variantLabel: item.variantLabel,
        variantKey: item.variantKey,
        menuItemId: item.menuItemId,
        instructions: item.instructions,
      };
      if (!entriesByKey.has(key)) {
        entriesByKey.set(key, {
          key,
          name: item.name,
          variantLabel: item.variantLabel,
          variantKey: item.variantKey,
          menuItemId: item.menuItemId,
          entries: [],
          orderIds: [],
          totalQty: 0,
        });
      }
      const group = entriesByKey.get(key);
      group.entries.push(entry);
      group.orderIds.push(order._id);
      group.totalQty += entry.quantity;

      if (!orderIdToUnpreparedEntries.has(order._id)) {
        orderIdToUnpreparedEntries.set(order._id, { order, entries: [] });
      }
      orderIdToUnpreparedEntries.get(order._id).entries.push({ ...entry, key });
    }
  }

  const orderIdsInBatches = new Set();
  const batches = [];
  if (batchItems) {
    for (const group of entriesByKey.values()) {
      const eligibleEntries = group.entries.filter((e) => batchEligible.has(e.orderId.toString()));
      const uniqueEligibleOrders = new Set(eligibleEntries.map((e) => e.orderId)).size;
      if (group.totalQty >= 2 && uniqueEligibleOrders >= 2) {
        batches.push(group);
        group.entries.forEach((e) => orderIdsInBatches.add(e.orderId));
      }
    }
  }
  // With batching off `batches` stays empty, so the filter below keeps every line
  // on its own order's ticket — the work is regrouped, never dropped.

  const singleOrderEntries = [...orderIdToUnpreparedEntries.entries()]
    .map(([orderId, { order, entries }]) => {
      const notInBatch = entries.filter((e) => !batches.some((b) => b.key === e.key));
      return { orderId, order, items: notInBatch, madeItems: orderIdToMadeEntries.get(orderId) || [] };
    })
    .filter((x) => x.items.length > 0)
    .sort((a, b) => new Date(a.order.createdAt).getTime() - new Date(b.order.createdAt).getTime());

  const singles = singleOrderEntries.slice(0, CAFE_MAKE_NEXT_SINGLES_CAP);
  const queued = singleOrderEntries.slice(CAFE_MAKE_NEXT_SINGLES_CAP);

  return { batches, singles, queued, doneToday };
}

export async function listOrders(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { status, limit = 25, skip = 0, search, view, tableType, station, scope: scopeFromQuery, orderType, startDate, endDate, source, paymentStatus, paymentMethod, discounted, edited } =
      req.query;
    /** `scope` is canonical; `orderType` is accepted as an alias for API/doc parity. */
    const scope = scopeFromQuery || orderType;
    const filter = { restaurantId };
    if (source) {
      const VALID_SOURCES = ['dinein', 'delivery', 'swiggy', 'zomato'];
      const sources = String(source).split(',').map((s) => s.trim()).filter((s) => VALID_SOURCES.includes(s));
      if (sources.length) filter.source = { $in: sources };
    }
    if (status) {
      const statuses = status.split(',').map((s) => s.trim()).filter(Boolean);
      if (statuses.length) filter.status = { $in: statuses };
    }
    if (view === 'kitchen') {
      filter.status = filter.status
        ? { ...filter.status, $nin: ['pending_approval', 'rejected'] }
        : { $nin: ['pending_approval', 'rejected'] };
      // "Skip KOT" punches are not the kitchen's to make (#313).
      filter.kotSkipped = { $ne: true };
    }
    if (tableType === 'room') filter.tableType = 'room';
    else if (scope === 'dine_in') {
      filter.orderType = 'dine_in';
      filter.tableType = { $ne: 'room' };
    } else if (scope === 'delivery') {
      filter.orderType = 'delivery';
    } else if (scope === 'counter') {
      filter.orderType = 'counter';
    } else if (scope === 'room') {
      filter.tableType = 'room';
    }
    if (paymentStatus === 'unpaid') filter['payment.status'] = { $ne: 'paid' };
    else if (paymentStatus === 'paid') filter['payment.status'] = 'paid';
    // How the bill was paid. Mirrors the tender rules every money report uses
    // (utils/paymentTender.js): legacy `manual` counts as cash, and a split-tender bill
    // is matched on its split rows — its top-level paymentMethod collapses to 'manual',
    // so matching that alone would file a upi+card split under Cash.
    if (paymentMethod && TENDER_METHODS.includes(paymentMethod)) {
      const methods = paymentMethod === 'cash' ? ['cash', 'manual'] : [paymentMethod];
      filter.$and = (filter.$and || []).concat([{
        $or: [
          // 2+ split rows ⇒ a real split; match if any leg used this method.
          { 'payment.split.1': { $exists: true }, 'payment.split': { $elemMatch: { method: { $in: methods }, amount: { $gt: 0 } } } },
          { 'payment.split.1': { $exists: false }, paymentMethod: { $in: methods } },
        ],
      }]);
    }
    // Only bills that carried a discount / free-bill give-away.
    if (discounted === 'true') filter.discountAmount = { $gt: 0 };
    // Changed after punching (Edit panel or an item removed) — see Order.editedAt.
    if (edited === 'true') filter.editedAt = { $type: 'date' };
    // Bogus/internal punches are a separate section: shown only under the Internal tab, kept out
    // of the normal management tabs. The kitchen view (KDS) is exempt — internal punches still cook.
    if (scope === 'internal') {
      filter['internal.isInternal'] = true;
    } else if (view !== 'kitchen') {
      filter['internal.isInternal'] = { $ne: true };
    }
    if (startDate && endDate) {
      // Interpret the date range in the outlet's business day (timezone + businessDayStart),
      // not UTC — so "Today" on the orders page matches the outlet's set hours.
      const rDoc = await Restaurant.findById(restaurantId).select('settings.timezone settings.businessDayStart').lean();
      const { start, end } = businessWindow(rDoc, startDate, endDate);
      filter.createdAt = { $gte: start, $lt: end };
    }
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(escaped, 'i');
      filter.$or = [
        { customerName: re },
        { customerPhone: re },
        { orderNumber: re },
      ];
    }

    // Read once, early, for the kitchen view: isUnifiedKds decides the page size below
    // (before the orders query runs), and the same doc is reused further down instead
    // of a second lookup for cafe/segment/stations.
    let kitchenRestaurant = null;
    if (view === 'kitchen') {
      kitchenRestaurant = await Restaurant.findById(restaurantId)
        // batchItems has to be in the projection or it reads undefined here and the
        // owner's switch silently does nothing — the same shape of bug that dropped
        // the UPI QR off printed bills.
        .select('segment flags.unifiedKds settings.kitchen.cafeMode settings.kitchen.batchItems settings.kitchen.kds settings.kitchen.stations')
        .lean();
    }
    const isUnifiedBoard = isUnifiedKds(kitchenRestaurant);
    if (isUnifiedBoard) {
      // The board's own statuses + the ready clear go into the query (not just the
      // post-filter below), so cleared ready orders are never read and can never
      // fill the 200-order cap ahead of a live ticket. $and, not a top-level $or:
      // `filter` may already own an $or (search) or $and (tender).
      delete filter.status;
      filter.$and = (filter.$and || []).concat([unifiedBoardStatusClause(kitchenRestaurant)]);
    }

    const parsedLimit = isUnifiedBoard ? UNIFIED_KDS_BOARD_CAP : Math.min(Number(limit) || 25, 100);
    const parsedSkip = isUnifiedBoard ? 0 : Math.max(Number(skip) || 0, 0);

    const sortOrderRaw = String(req.query.sortOrder || '').toLowerCase();
    const sortDir = sortOrderRaw === 'asc' || sortOrderRaw === '1' ? 1 : -1;

    /**
     * Page by BILL, not by order row.
     *
     * A dine-in table's rounds are separate Order docs sharing one sessionId, and
     * the Orders page merges them into a single row. That merge is client-side,
     * so with `skip`/`limit` applied to raw rows it could only ever join the
     * rounds that happened to land on the same page of 25 — and on a busy day
     * most rounds have their siblings on another page. Jalaram ran 201 orders
     * across 86 sessions, up to 9 rounds on one table, and the list showed 199
     * lone rounds: every bill looked split, and the order numbers looked
     * scrambled because a merged row sorts by its FIRST round while an orphaned
     * one sorts by its own time.
     *
     * So the page is chosen over GROUPS here, then every round belonging to those
     * groups is returned. The response can therefore exceed `limit` rows — that
     * is the point; they collapse to `limit` bills on screen — while `total`
     * counts bills, making "Showing 1-25 of N" true.
     *
     * Opt-in, and never for the kitchen: the KDS needs one ticket per round.
     */
    const wantsGrouping = ['1', 'true', 'yes'].includes(String(req.query.groupBySession || '').toLowerCase())
      && view !== 'kitchen';

    let orders;
    let total;
    if (wantsGrouping) {
      // Mirrors the client's `groupable` test in mergeDineInBySession: a counter,
      // delivery or internal punch is its own bill and groups only with itself.
      const groupKey = {
        $cond: [
          {
            $and: [
              { $ne: [{ $ifNull: ['$sessionId', null] }, null] },
              { $ne: ['$internal.isInternal', true] },
              {
                $or: [
                  { $eq: ['$orderType', 'dine_in'] },
                  { $in: [{ $ifNull: ['$tableType', ''] }, ['dine_in', 'room']] },
                ],
              },
            ],
          },
          '$sessionId',
          '$_id',
        ],
      };
      /**
       * $match does NOT cast like find() does. `filter.restaurantId` is the raw
       * string off the route, which find() quietly turns into an ObjectId via the
       * schema — an aggregation would compare string to ObjectId and match
       * nothing, returning an empty page on a busy restaurant. Cast it here.
       */
      const aggMatch = {
        ...filter,
        restaurantId: mongoose.Types.ObjectId.isValid(restaurantId)
          ? new mongoose.Types.ObjectId(restaurantId)
          : filter.restaurantId,
      };

      let keys;
      if (filter.createdAt) {
        // A bill's "day" for this filter follows its CURRENT token, not when it was
        // punched — the same question the token-rollover cron answers when it renumbers
        // a still-open table into the new business day. Otherwise a table renumbered at
        // midnight (see cron.service.js runTokenRolloverSweep) shows its fresh #1 token
        // but stays listed under yesterday, which is exactly the inconsistency this was
        // built to close: the number says "new day" and the list says "old day".
        //
        // tokenMintedAt is set once per bill (at mint, and again by the rollover cron)
        // and — since checkNumber.service.js's reserveRoundNumbering copies it onto every
        // later round too — every live round of a bill agrees on the same value. So unlike
        // createdAt (which genuinely differs per round and needs the candidate/re-verify
        // dance below it replaces), a bill's day can be read off ANY one of its rounds
        // directly, no unbounded re-fetch-and-verify needed for membership itself.
        //
        // The one exception: bills that predate this field entirely (tokenMintedAt is
        // null on every round) have no token-based day to fall back on — those keep using
        // their true opening time (min createdAt across all rounds), exactly as before,
        // so historical dates are unaffected.
        const { createdAt: dateRange, ...aggMatchNoDate } = aggMatch;
        // $and, not a spread-in $or key: aggMatchNoDate can already own an $or (e.g. the
        // search filter matches customerName/customerPhone/orderNumber) — overwriting it
        // with a second top-level $or would silently drop the search filter here.
        // Cheap candidate pass: a bill qualifies as a candidate if EITHER signal touches
        // the window — broadened from the old createdAt-only match so a bill opened days
        // ago but rolled over into today isn't missed just because its createdAt is old.
        const candidates = await Order.aggregate([
          { $match: { $and: [aggMatchNoDate, { $or: [{ createdAt: dateRange }, { tokenMintedAt: dateRange }] }] } },
          { $addFields: { _groupKey: groupKey } },
          { $group: { _id: '$_groupKey' } },
        ]);
        const candidateKeys = candidates.map((c) => c._id).filter(Boolean);
        const allRounds = candidateKeys.length
          ? await Order.aggregate([
            { $match: { $and: [aggMatchNoDate, { $or: [{ sessionId: { $in: candidateKeys } }, { _id: { $in: candidateKeys } }] }] } },
            { $addFields: { _groupKey: groupKey } },
            { $project: { _groupKey: 1, createdAt: 1, tokenMintedAt: 1 } },
          ])
          : [];
        const byGroup = new Map();
        for (const r of allRounds) {
          const k = String(r._groupKey);
          let g = byGroup.get(k);
          if (!g) { g = { key: r._groupKey, createdDay: null, tokenDay: null }; byGroup.set(k, g); }
          if (r.createdAt && (!g.createdDay || r.createdAt < g.createdDay)) g.createdDay = r.createdAt;
          if (r.tokenMintedAt && (!g.tokenDay || r.tokenMintedAt < g.tokenDay)) g.tokenDay = r.tokenMintedAt;
        }
        const inWindow = (d) => d && d >= dateRange.$gte && d < dateRange.$lt;
        const matched = [...byGroup.values()]
          .map((g) => ({ key: g.key, day: g.tokenDay || g.createdDay }))
          .filter((g) => inWindow(g.day));
        // _id breaks ties so a page boundary cannot drop or repeat a bill when two
        // bills land on the same millisecond.
        matched.sort((a, b) => {
          const diff = sortDir === 1 ? a.day - b.day : b.day - a.day;
          if (diff !== 0) return diff;
          const ka = String(a.key); const kb = String(b.key);
          return ka < kb ? -1 : ka > kb ? 1 : 0;
        });
        total = matched.length;
        keys = matched.slice(parsedSkip, parsedSkip + parsedLimit).map((g) => g.key);
      } else {
        const [pageAgg] = await Order.aggregate([
          { $match: aggMatch },
          { $addFields: { _groupKey: groupKey } },
          { $group: { _id: '$_groupKey', firstAt: { $min: '$createdAt' } } },
          { $sort: { firstAt: sortDir, _id: 1 } },
          {
            $facet: {
              page: [{ $skip: parsedSkip }, { $limit: parsedLimit }],
              count: [{ $count: 'n' }],
            },
          },
        ]);
        keys = (pageAgg?.page || []).map((g) => g._id).filter(Boolean);
        total = pageAgg?.count?.[0]?.n || 0;
      }
      keys = keys.filter(Boolean);
      // filter is re-applied, not dropped: a status/payment filter must narrow the
      // ROUNDS too, exactly as it did before grouping existed. createdAt is deliberately
      // excluded here — once a bill has qualified for this page, every one of its rounds
      // belongs on it regardless of that round's own timestamp (see above). Wrapped in
      // $and because `filter` may already own $or (search) and $and (tender).
      const { createdAt: _omitCreatedAt, ...rowFilter } = filter;
      orders = keys.length
        ? await Order.find({ $and: [rowFilter, { $or: [{ sessionId: { $in: keys } }, { _id: { $in: keys } }] }] })
          .sort({ createdAt: sortDir })
          .lean()
        : [];
    } else if (isUnifiedBoard) {
      // No countDocuments: the unified board answers `total = board.length` below.
      orders = await Order.find(filter)
        .sort({ createdAt: sortDir })
        .limit(parsedLimit)
        .lean();
    } else {
      [orders, total] = await Promise.all([
        Order.find(filter)
          .sort({ createdAt: sortDir })
          .skip(parsedSkip)
          .limit(parsedLimit)
          .lean(),
        Order.countDocuments(filter),
      ]);
    }

    if (station && station !== 'All' && view === 'kitchen') {
      // Stations are not a rail-mode idea. This used to read waveProgress alone,
      // which is written only under useRail/manualRail, so a cafe or QSR asking for
      // a station got every order back unfiltered — and those kitchens have
      // stations too (coffee counter, food counter, dessert station).
      //
      // The kitchen view already loaded the restaurant (with settings.kitchen.stations
      // in its projection) up top — reuse it; only fall back to a lookup if that
      // read came back empty.
      const stationDoc = kitchenRestaurant || await Restaurant.findById(restaurantId)
        .select('settings.kitchen.stations')
        .lean();
      const stations = stationDoc?.settings?.kitchen?.stations || [];
      orders = orders.filter((o) => orderMatchesStation(o, station, stations));
    }

    if (view === 'kitchen') {
      if (isUnifiedBoard) {
        // Unified board (spec 2026-10-07): stable oldest-first cards, server-side
        // ready clear, line stations — no priority re-sort, no cafe batches.
        const board = unifiedKitchenOrders(orders, kitchenRestaurant).map(enrichOrderForKitchen);
        return res.json({ orders: board, total: board.length });
      }
      if (orders.length > 0) {
        const hasRail = orders.some((o) => o.waveProgress?.length);
        orders = hasRail ? sortOrdersByRailPriority(orders) : sortOrdersByKitchenPriority(orders);
        orders = orders.map(enrichOrderForKitchen);
        const isCafe =
          kitchenRestaurant?.segment === 'cafe' || kitchenRestaurant?.segment === 'qsr' || kitchenRestaurant?.settings?.kitchen?.cafeMode === true;
        if (isCafe && !hasRail) {
          const cafeMakeNext = buildCafeMakeNext(orders, { batchItems: kitchenRestaurant?.settings?.kitchen?.batchItems });
          return res.json({ orders, total, ...cafeMakeNext });
        }
      }
    }
    // Takeaway + delivery tiles show a prep-aware timer — attach each order's prep estimate.
    if ((scope === 'counter' || scope === 'delivery') && orders.length) {
      const ids = [...new Set(orders.flatMap((o) => (o.items || []).map((it) => it.menuItemId)).filter(Boolean).map(String))];
      const prep = await MenuItem.find({ restaurantId, _id: { $in: ids } }).select('_id prepTime').lean();
      const prepMap = new Map(prep.map((m) => [String(m._id), Number(m.prepTime) || 10]));
      orders = orders.map((o) => ({
        ...o,
        prepMinutes: (o.items || []).reduce((s, it) => s + (prepMap.get(String(it.menuItemId)) || 0), 0),
      }));
    }
    res.json({ orders, total });
  } catch (err) {
    next(err);
  }
}

/** Aggregated stats for owner orders dashboard (date range). */
export async function ordersSummary(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { startDate, endDate } = req.query;
    const match = { restaurantId: new mongoose.Types.ObjectId(restaurantId) };
    if (startDate && endDate) {
      // Business-day window (outlet timezone + businessDayStart), consistent with listOrders.
      const rDoc = await Restaurant.findById(restaurantId).select('settings.timezone settings.businessDayStart').lean();
      const { start, end } = businessWindow(rDoc, startDate, endDate);
      match.createdAt = { $gte: start, $lt: end };
    }
    // Bogus/internal punches aren't sales — count them separately and keep them out of the totals.
    const internalMatch = { ...match, 'internal.isInternal': true };
    match['internal.isInternal'] = { $ne: true };
    // Action-bar counts span EVERY status (incl. pending_approval / cancelled) and
    // every payment state (to_settle is literally "not yet paid") — capture the
    // match before settledMatch narrows it for the sales figures below.
    const actionMatch = { ...match };

    // Revenue figures (totals/byKind/topItem) count only SETTLED bills — live,
    // non-cancelled status AND payment.status='paid' — dated by when they were
    // paid (payment.paidAt), not punched. See settledMatch (orderRollup.js) and
    // 2026-08-30-settlement-based-revenue-recognition-design.md.
    const { createdAt: dateRange, ...matchNoDate } = match;
    const salesMatch = settledMatch(matchNoDate, dateRange);

    const [totals, byKind, topItem, internalCount, actionAgg, listByKind] = await Promise.all([
      // Count DISTINCT bills (dine-in rounds sharing a session collapse to one order),
      // then sum their revenue — so multi-round bills count once, not once per round.
      Order.aggregate([
        { $match: salesMatch },
        billKeyAddFields,
        { $group: { _id: '$_billKey', total: { $sum: { $ifNull: ['$total', 0] } } } },
        { $group: { _id: null, count: { $sum: 1 }, revenue: { $sum: '$total' } } },
      ]),
      // Per-channel bill counts + revenue (rounds of one bill counted once).
      Order.aggregate([
        { $match: salesMatch },
        billKeyAddFields,
        {
          $group: {
            _id: {
              kind: { $cond: [{ $eq: ['$tableType', 'room'] }, 'room', '$orderType'] },
              bill: '$_billKey',
            },
            total: { $sum: { $ifNull: ['$total', 0] } },
          },
        },
        { $group: { _id: '$_id.kind', count: { $sum: 1 }, revenue: { $sum: '$total' } } },
      ]),
      Order.aggregate([
        { $match: salesMatch },
        { $unwind: '$items' },
        { $group: { _id: '$items.name', qty: { $sum: '$items.quantity' } } },
        { $sort: { qty: -1 } },
        { $limit: 1 },
      ]),
      Order.countDocuments(internalMatch),
      // Action buckets — raw-order counts of what needs attention, across all statuses.
      Order.aggregate([
        { $match: actionMatch },
        {
          $group: {
            _id: null,
            needs_approval: { $sum: { $cond: [{ $eq: ['$status', 'pending_approval'] }, 1, 0] } },
            in_kitchen: { $sum: { $cond: [{ $in: ['$status', ['received', 'preparing']] }, 1, 0] } },
            ready: { $sum: { $cond: [{ $eq: ['$status', 'ready'] }, 1, 0] } },
            out_for_delivery: { $sum: { $cond: [{ $eq: ['$status', 'out_for_delivery'] }, 1, 0] } },
            to_settle: {
              $sum: {
                $cond: [
                  { $and: [{ $in: ['$status', ['served', 'delivered']] }, { $ne: ['$payment.status', 'paid'] }] },
                  1, 0,
                ],
              },
            },
            cancelled: { $sum: { $cond: [{ $in: ['$status', ['cancelled', 'rejected']] }, 1, 0] } },
          },
        },
      ]),
      // What the LIST shows: every bill punched in the window, any status or
      // payment state, a table's rounds counted once. The header and type tabs
      // read this — they sat beside the list saying "2 orders" / "Dine-in (0)"
      // while it showed an unpaid dine-in table, because the settled-only
      // figures above were all they had.
      Order.aggregate([
        { $match: actionMatch },
        billKeyAddFields,
        { $group: { _id: { kind: { $cond: [{ $eq: ['$tableType', 'room'] }, 'room', '$orderType'] }, bill: '$_billKey' } } },
        { $group: { _id: '$_id.kind', count: { $sum: 1 } } },
      ]),
    ]);

    const t = totals[0] || { count: 0, revenue: 0 };
    const a = actionAgg[0] || {};
    const countsByAction = {
      needs_approval: a.needs_approval || 0,
      in_kitchen: a.in_kitchen || 0,
      ready: a.ready || 0,
      out_for_delivery: a.out_for_delivery || 0,
      to_settle: a.to_settle || 0,
      cancelled: a.cancelled || 0,
    };
    const countsByTab = { all: t.count, dine_in: 0, delivery: 0, counter: 0, room: 0, internal: internalCount };
    const revenueByTab = { dine_in: 0, delivery: 0, counter: 0, room: 0 };
    for (const b of byKind) {
      const k = b._id;
      if (k && countsByTab[k] !== undefined) countsByTab[k] = b.count;
      if (k && revenueByTab[k] !== undefined) revenueByTab[k] = b.revenue;
    }
    const listCountsByTab = { all: 0, dine_in: 0, delivery: 0, counter: 0, room: 0, internal: internalCount };
    for (const b of listByKind) {
      listCountsByTab.all += b.count;
      if (b._id && listCountsByTab[b._id] !== undefined && b._id !== 'internal') listCountsByTab[b._id] = b.count;
    }

    res.json({
      totalOrders: t.count,
      totalRevenue: t.revenue,
      avgOrderValue: t.count ? Math.round((t.revenue / t.count) * 100) / 100 : 0,
      // Settled bills (revenue basis) — what totalOrders/AOV are counted on.
      countsByTab,
      // Every bill in the window, any status — what the list and its tabs show.
      listTotal: listCountsByTab.all,
      listCountsByTab,
      revenueByTab,
      countsByAction,
      topItem: topItem[0] ? { name: topItem[0]._id, quantity: topItem[0].qty } : null,
    });
  } catch (err) {
    next(err);
  }
}

export async function pipelineCounts(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const counts = await Order.aggregate([
      { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId), status: { $in: ['received', 'preparing', 'ready'] }, createdAt: { $gte: today } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    const result = { received: 0, preparing: 0, ready: 0 };
    for (const c of counts) result[c._id] = c.count;
    res.json(result);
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

// Same story as waitlistEngine's getSmartAvgDining (cached 2026-09-19 after it
// was 35% of API CPU): this one ALSO downloaded every closed session of the
// last 30 days on every /orders/active-by-table poll from every till — ~40k
// calls a day on prod, the endpoint's p95 at 383ms and a large share of the
// Atlas data-transfer bill. A 30-day average moves by minutes per day, so a
// 5-minute per-restaurant cache changes nothing visible. Concurrent callers
// share one computation; failures are not cached.
const LEARNED_AVG_TTL_MS = 5 * 60 * 1000;
const learnedAvgCache = new Map(); // restaurantId -> { at, promise }

/** Test hook. */
export function _resetLearnedAvgCache() { learnedAvgCache.clear(); }

/** Learned average dining minutes (cached 5 min per restaurant), or null if insufficient data. */
export function getLearnedAvgDiningMinutes(restaurantId) {
  const key = String(restaurantId);
  const now = Date.now();
  const hit = learnedAvgCache.get(key);
  if (hit && now - hit.at < LEARNED_AVG_TTL_MS) return hit.promise;
  const promise = computeLearnedAvgDiningMinutes(restaurantId);
  learnedAvgCache.set(key, { at: now, promise });
  promise.catch(() => { if (learnedAvgCache.get(key)?.promise === promise) learnedAvgCache.delete(key); });
  if (learnedAvgCache.size > 5000) {
    for (const [k, v] of learnedAvgCache) if (now - v.at >= LEARNED_AVG_TTL_MS) learnedAvgCache.delete(k);
  }
  return promise;
}

/** Returns learned average dining duration in minutes from closed sessions (last 30 days), or null if insufficient data. */
async function computeLearnedAvgDiningMinutes(restaurantId) {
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

// Menu prep times for the spot-map timer change when the owner edits a dish,
// not between two polls. Cached briefly per restaurant instead of reading the
// whole menu on every /active-by-table call; a dish added in the last 2 minutes
// just uses the 10-minute default meanwhile.
const MENU_PREP_TTL_MS = 2 * 60 * 1000;
const menuPrepCache = new Map(); // restaurantId -> { at, promise }
function getMenuPrepTimes(restaurantId) {
  const key = String(restaurantId);
  const now = Date.now();
  const hit = menuPrepCache.get(key);
  if (hit && now - hit.at < MENU_PREP_TTL_MS) return hit.promise;
  // .exec(): a Mongoose Query is a one-shot thenable — sharing it between callers
  // re-runs it ("Query was already executed"). A real promise can be awaited by many.
  const promise = MenuItem.find({ restaurantId }).select('_id prepTime').lean().exec();
  menuPrepCache.set(key, { at: now, promise });
  promise.catch(() => { if (menuPrepCache.get(key)?.promise === promise) menuPrepCache.delete(key); });
  if (menuPrepCache.size > 5000) {
    for (const [k, v] of menuPrepCache) if (now - v.at >= MENU_PREP_TTL_MS) menuPrepCache.delete(k);
  }
  return promise;
}
/** Test hook. */
export function _resetMenuPrepCache() { menuPrepCache.clear(); }

export async function getActiveOrdersByTable(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const [restaurant, tables, openSessions, waitlistEntries, learnedAvgDining, smartAvgDining, menuPrep] = await Promise.all([
      // Only the three settings this endpoint reads — `settings` whole is the
      // biggest field on the restaurant and was shipped on every poll.
      Restaurant.findById(restaurantId)
        .select('settings.avgDiningDurationMinutes settings.turnoverBufferMinutes settings.requireTableOccupancy flags.tableBillStates flags.assistAlerts')
        .lean(),
      Table.find({ restaurantId, isActive: true }).sort({ tableNumber: 1 }).select('_id tableNumber label capacity orderingEnabled tableType floorOrWing isAc').lean(),
      TableSession.find({ restaurantId, endedAt: null }).select('tableId startedAt billRequestedAt billPrintedAt assistanceRequestedAt assistanceType payment manualDiscount mergedTableIds').lean(),
      WaitlistEntry.find({ restaurantId, status: 'waiting' }).sort({ createdAt: 1 }).lean(),
      getLearnedAvgDiningMinutes(restaurantId),
      getSmartAvgDining(restaurantId),
      getMenuPrepTimes(restaurantId),
    ]);
    const settings = restaurant?.settings || {};
    const assistOn = restaurant?.flags?.assistAlerts === true;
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

    // Group sessions by tableId — a table may have >1 open session due to
    // the prior find-then-create race (now fixed with upsertOpenSession).
    // We aggregate across ALL of them so the display is correct even if
    // duplicates exist in production data.
    const sessionsByTableId = new Map();
    for (const s of openSessionsWithExpectedFreeAt) {
      const key = s.tableId.toString();
      if (!sessionsByTableId.has(key)) sessionsByTableId.set(key, []);
      sessionsByTableId.get(key).push(s);
      // Merged seating: linked tables show the SAME session (status, bill, timer).
      for (const mid of s.mergedTableIds || []) {
        const mkey = mid.toString();
        if (!sessionsByTableId.has(mkey)) sessionsByTableId.set(mkey, []);
        sessionsByTableId.get(mkey).push(s);
      }
    }
    // tableNumber lookup for the "merged with T#" hint on each linked tile.
    const numberByTableId = new Map(tables.map((t) => [t._id.toString(), t.tableNumber]));

    // Item prep-time map for the spot-map timer's "prep + buffer" allowance.
    const prepMap = new Map(menuPrep.map((m) => [String(m._id), Number(m.prepTime) || 10]));

    // Batch ALL order reads instead of ~3-4 findOnes PER TABLE (this endpoint is polled
    // continuously): one query for every open session's orders + one for pending room
    // orders on empty room tables, then group in memory.
    const allSessionIds = openSessionsWithExpectedFreeAt.map((s) => s._id);
    const roomTableIdsNoSession = tables
      .filter((t) => t.tableType === 'room' && !sessionsByTableId.has(t._id.toString()))
      .map((t) => t._id);
    const [sessionOrderRows, pendingRoomRows] = await Promise.all([
      allSessionIds.length
        ? Order.find({ restaurantId, sessionId: { $in: allSessionIds } })
            .select('_id orderNumber status customerId customerName sessionId total items createdAt')
            .sort({ createdAt: -1 }).lean()
        : Promise.resolve([]),
      roomTableIdsNoSession.length
        ? Order.find({ restaurantId, tableId: { $in: roomTableIdsNoSession }, status: 'pending_approval' })
            .select('_id orderNumber tableId createdAt').sort({ createdAt: -1 }).lean()
        : Promise.resolve([]),
    ]);
    const ordersBySession = new Map();
    for (const o of sessionOrderRows) {
      const k = String(o.sessionId);
      if (!ordersBySession.has(k)) ordersBySession.set(k, []);
      ordersBySession.get(k).push(o);
    }
    const pendingRoomByTable = new Map();
    for (const o of pendingRoomRows) {
      const k = String(o.tableId);
      if (!pendingRoomByTable.has(k)) pendingRoomByTable.set(k, o); // desc sort → first seen is latest
    }

    const result = tables.map((table) => {
      const tableSessions = sessionsByTableId.get(table._id.toString());
      if (!tableSessions || tableSessions.length === 0) {
        const pendingRoomOrder = table.tableType === 'room'
          ? (pendingRoomByTable.get(table._id.toString()) || null)
          : null;
        return {
          tableId: table._id,
          tableNumber: table.tableNumber,
          label: table.label,
          capacity: table.capacity ?? 4,
          orderingEnabled: table.orderingEnabled !== false,
          tableType: table.tableType || 'dine_in',
          floorOrWing: table.floorOrWing,
          isAc: !!table.isAc,
          status: pendingRoomOrder ? 'pending_captain' : 'free',
          orderId: pendingRoomOrder?._id ?? null,
          orderNumber: pendingRoomOrder?.orderNumber ?? null,
          hasOpenSession: false,
        };
      }
      // All orders across this table's open session(s), newest first.
      const orders = tableSessions
        .flatMap((s) => ordersBySession.get(String(s._id)) || [])
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      const latestOrder = orders[0] || null;
      const activeOrder = orders.find((o) => ACTIVE_STATUSES.includes(o.status)) || null;
      // A rejected order is as dead as a cancelled one: it is never billed (#311).
      const sessionOrders = orders.filter((o) => o.status !== 'cancelled' && o.status !== 'rejected');
      const runningTotal = sessionOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
      const prepMinutes = sessionOrders.reduce(
        (sum, o) => sum + (o.items || []).reduce((s, it) => s + (prepMap.get(String(it.menuItemId)) || 0), 0),
        0,
      );
      // "Open session, no active order" means the food is done and the bill is
      // due — unless every order on it is dead. A session left open by a reject
      // from before #311 has nothing to bill, so it must not read "Bill asked".
      // Consumed by BOTH arms of the status derivation below.
      const onlyDeadOrders = orders.length > 0 && sessionOrders.length === 0;
      // Primary session: the one containing the most recent order, or the
      // most recently started if there are no orders (e.g. an empty ghost session).
      const primarySession = latestOrder?.sessionId
        ? (tableSessions.find((s) => s._id.toString() === latestOrder.sessionId.toString()) ?? tableSessions[0])
        : tableSessions.reduce((a, b) => (a.startedAt > b.startedAt ? a : b));
      // Flag off: the single legacy catch-all. Flag on: derive the honest state
      // from facts — a live order beats everything (a new round takes the tile
      // back), a printed bill beats "asked" (later, more actionable fact), and
      // a session with only cancelled/no orders is just seated.
      /**
       * A live order beats a printed bill ONLY when it is a NEW round — punched AFTER the
       * slip was handed over. An order that PREDATES the print is the meal that bill
       * covers, so the printed bill still governs the tile.
       *
       * This is not a nicety, and "any live order wins" is the obvious-looking rule that
       * does not work. Measured on prod 2026-11-24: 96% of orders on currently-open tables
       * sit in a LIVE status (`received`) from punch right through to settle, because
       * settle is what flips spot-map orders to `served` and nothing on the spot map marks
       * one served before then (La Tinns at that moment: 17 live, 0 served). So with the
       * simpler rule, `bill_printed` could never once appear at the store that filed the
       * ticket — printing a bill would leave the tile reading "Making" forever.
       *
       * Belt and braces with the `$unset` on punch (clearBillPrintedAtBestEffort): that
       * clear is deliberately best-effort and may be lost, and this comparison still gets
       * the tile right when it is.
       */
      const printedAt = restaurant?.flags?.tableBillStates ? primarySession.billPrintedAt : null;
      // `activeOrder` is the NEWEST active order (orders are sorted newest-first and
      // `.find()` takes the first match), so this asks "was ANY live order punched after
      // the print?" — which is the right quantifier. The oldest would hide a genuine new
      // round behind a bill printed before it.
      // A same-millisecond tie resolves to `bill_printed` (`>` is strict). That is a
      // choice, not an accident: the print is the later fact in the only ordering we can
      // observe. Do not "fix" it to `>=`.
      const isNewRound = !!activeOrder && (!printedAt || new Date(activeOrder.createdAt) > new Date(printedAt));
      let status;
      if (!isNewRound && restaurant?.flags?.tableBillStates) {
        // #311's complaint was that a session whose orders are ALL dead
        // (cancelled or rejected) read "Bill asked" with nothing to bill. With
        // the flag off, `free` was the only other answer available. With it on,
        // `seated` is the better one and still satisfies #311: the diner whose
        // order was cancelled IS at the table, the tile no longer claims a bill
        // is due, and `seated` is exactly the state that offers Clear table.
        // So `onlyDeadOrders` is deliberately NOT special-cased here — it falls
        // through to `seated` via the empty `sessionOrders` below.
        status = printedAt ? 'bill_printed'
          : primarySession.billRequestedAt ? 'bill_asked'
          : sessionOrders.length ? 'bill_due'
          : 'seated';
      } else {
        status = activeOrder ? activeOrder.status : onlyDeadOrders ? 'free' : 'pending_bill';
      }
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
        isAc: !!table.isAc,
        status,
        orderId: latestOrder?._id,
        orderNumber: latestOrder?.orderNumber,
        hasOpenSession: true,
        billRequested: !!primarySession.billRequestedAt,
        ...(primarySession.billRequestedAt && { billRequestedAt: primarySession.billRequestedAt }),
        // #308: orthogonal to `status` on purpose — a table that is Making can
        // also be calling a waiter, and one enum cannot say both.
        ...(assistOn && primarySession.assistanceRequestedAt
          ? {
              assistanceRequested: true,
              assistanceRequestedAt: primarySession.assistanceRequestedAt,
              assistanceType: primarySession.assistanceType || 'waiter',
            }
          : {}),
        sessionPaymentStatus: primarySession.payment?.status === 'paid' ? 'paid' : 'unpaid',
        _customerId: latestOrder?.customerId,
        customerName: latestOrder?.customerName || null,
        runningTotal: Math.round(runningTotal * 100) / 100,
        prepMinutes,
        hasManualDiscount: !!primarySession.manualDiscount,
        manualDiscountAmount: primarySession.manualDiscount?.amount ?? null,
      };
      // Merged seating: list the OTHER tables in this group so tiles can show
      // "with T4" and the running sheet can explain the combined bill.
      const groupIds = [primarySession.tableId, ...(primarySession.mergedTableIds || [])]
        .map(String)
        .filter((id) => id !== table._id.toString());
      if ((primarySession.mergedTableIds || []).length > 0) {
        base.mergedWith = groupIds.map((id) => numberByTableId.get(id)).filter((n) => n != null);
      }
      if (!isRoom) {
        const startedAt = primarySession.startedAt;
        const expectedFreeAtMs = primarySession.expectedFreeAt;
        base.sessionStartedAt = startedAt;
        base.expectedFreeAt = new Date(expectedFreeAtMs);
        base.estimatedMinutesUntilFree = Math.max(0, Math.round((expectedFreeAtMs - nowMs) / 60000));
      }
      return base;
    });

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

    const waitlistWithEstimates = computeWaitEstimatesSmart(
      openSessions,
      waitlistEntries,
      tables,
      avgDiningMin,
      turnoverBufferMin,
      smartAvgDining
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

/** Smart seating suggestions: seatNow, seatSoon, needsMerge, overdue, lingerAlerts (from waitlistEngine). */
export async function getSeatingSuggestions(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const restaurant = await Restaurant.findById(restaurantId).select('plan').lean();
    if (!hasPlanFeature(restaurant, 'waitlist')) {
      return res.status(403).json({ error: 'Waitlist is available on Growth plan and above' });
    }
    const result = await getSmartSeatingSuggestions(restaurantId);
    res.json(result);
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
    // Fetch pre-update state: status (for ring cancel logic) + items (for ETA on preparing).
    const preUpdateOrder = await Order.findOne({ _id: orderId, restaurantId }).select('status items source orderType').lean();
    // out_for_delivery is owned by the dispatch service — it needs a rider, the
    // dispatch timestamps and the customer push. Letting the KDS PATCH straight to it
    // would recreate the exact bug dispatch exists to fix.
    if (status === 'out_for_delivery' && preUpdateOrder?.orderType === 'delivery') {
      return res.status(409).json({
        error: 'Use dispatch to send a delivery order out',
        code: 'use_dispatch',
      });
    }
    const wasPendingApproval = preUpdateOrder?.status === 'pending_approval';
    const prevStatus = preUpdateOrder?.status ?? null;
    if (status === 'preparing') {
      update.preparingAt = new Date();
      const newEta = await computePreparingEta(restaurantId, preUpdateOrder?.items);
      if (newEta !== undefined) update.estimatedTime = newEta;
    }
    if (status === 'ready') update.readyAt = new Date();
    if (status === 'served' && req.body.paymentMethod) {
      const validMethods = ['cash', 'upi', 'card', 'online', 'manual'];
      if (validMethods.includes(req.body.paymentMethod)) {
        update.paymentMethod = req.body.paymentMethod;
      }
    }
    if (status === 'served') update.servedAt = new Date();
    const versionProvided = req.body.version != null;
    const filter = { _id: orderId, restaurantId };
    if (versionProvided) filter.version = req.body.version;
    const updateOp = { $set: update };
    if (versionProvided) updateOp.$inc = { version: 1 };
    const order = await Order.findOneAndUpdate(filter, updateOp, { new: true });
    if (!order && versionProvided) {
      return res.status(409).json({ error: 'Order was updated by another user', stale: true });
    }
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    await recordOrderAudit({
      req,
      order,
      action: 'status_change',
      changes: [{ field: 'status', from: prevStatus, to: order.status }],
    });

    // Aggregator sync: record target Dyno status code + cancel any pending ring.
    if (order.source === 'swiggy' || order.source === 'zomato') {
      try {
        let targetCode = null;
        if (status === 'received') targetCode = 1;
        else if (status === 'ready') targetCode = 3;
        else if (status === 'cancelled') targetCode = 5;

        if (targetCode != null) {
          await setDynoTargetStatus(order._id, targetCode);
        }

        if (targetCode === 5) {
          await AggregatorAlert.create({
            restaurantId: order.restaurantId,
            type: 'reject_unconfirmed',
            payload: { orderId: order._id, externalOrderId: order.externalOrderId },
          }).catch(() => {});
        }

        // Only cancel ring on the transition OUT of pending_approval.
        // Use the pre-update status so that subsequent kitchen-side updates
        // (e.g. received → preparing) don't re-invoke cancel().
        if (wasPendingApproval) {
          const { getRingService } = await import('../services/aggregatorRing.singleton.js');
          const reason = status === 'cancelled' ? 'rejected' : 'accepted';
          getRingService().cancel(String(order._id), reason);
        }
      } catch (err) {
        console.error('[dyno] updateOrderStatus aggregator hook failed:', err.message);
      }
    }

    const io = req.app.get('io');
    if (io) {
      const payload = await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);
      if (order.status === 'ready') {
        io.to(`restaurant:${restaurantId}`).emit('order:ready', payload);
        // Chotu tells the captain who punched it (flag-gated inside).
        import('../services/voice/dialog/readyNotice.js')
          .then(({ announceReady }) => announceReady(order, { readyBy: req.user?.id }))
          .catch(() => {});
        if (order.sessionId) {
          io.of('/customer').to(`session:${order.sessionId}`).emit('order:ready_at_table', {
            orderNumber: order.orderNumber,
            tableNumber: order.tableNumber,
            status: 'ready',
          });
        }
      }
    }

    res.json(order);

    // Deferred, fire-and-forget — every branch below exists only to build the
    // payload for an already-fire-and-forget push/WhatsApp send (sendPushForOrder
    // and sendOrderWhatsApp were already .catch()-guarded, never awaited by the
    // caller), yet the context-gathering itself (getOrderPushContext, the
    // Restaurant lookup, and — worst of all — the 'served' upsell computation's
    // MenuItem/Order.aggregate chain) was awaited before the response on this,
    // the highest-frequency endpoint in the app (every KDS status tap). None of
    // it needs to block the tap. Exposed so tests can `await res.statusSideEffects`.
    res.statusSideEffects = (async () => {
      try {
        // Shared with the unified KDS tap routes (kds.controller.js) so the two
        // can never drift — see services/orderStatusEffects.js.
        await sendStatusTransitionAlerts(restaurantId, order);
        if (order.status === 'ready') {
          // Predictive-ETA learning: record actual prep time for this order's items.
          if (order.preparingAt && order.readyAt) {
            const actualSec = (new Date(order.readyAt).getTime() - new Date(order.preparingAt).getTime()) / 1000;
            const seedSecFor = (id) => {
              const line = (order.items || []).find((it) => String(it.menuItemId) === String(id));
              return line && line.prepTime != null ? line.prepTime * 60 : 600;
            };
            prepStats
              .recordOrderCompletion(restaurantId, order, actualSec, seedSecFor)
              .catch((e) => console.error('[kds] prep-stats record failed:', e.message));
          }
          // Serve-ready floor ping (dine-in/room): notify floor staff in-app + push +
          // real-time. Fires whether the cook said "ho gaya" by voice or tapped Ready.
          if (order.orderType === 'dine_in') {
            const { title: serveTitle, body: serveBody } = serveReadyNotice(order);
            createNotification(io, {
              restaurantId, type: 'order_ready', title: serveTitle, body: serveBody,
              severity: 'info', refType: 'order', refId: order._id, deepLink: '/kitchen',
            }).catch((err) => console.error('[kds] serve-ready notify failed:', err.message));
          }
        }
        if (order.status === 'served') {
          let serveBody = 'Tap to see what to try next.';
          try {
            const restaurant = await Restaurant.findById(restaurantId).select('settings.upsell.priorityItemIds').lean();
            const priorityIds = restaurant?.settings?.upsell?.priorityItemIds;
            let upsellItem = null;
            if (Array.isArray(priorityIds) && priorityIds.length > 0) {
              const items = await MenuItem.find({ _id: { $in: priorityIds }, restaurantId, isAvailable: { $ne: false } })
                .select('name category')
                .lean();
              const dessertOrDrink = items.find((i) => {
                const c = (i.category || '').toLowerCase();
                return c.includes('dessert') || c.includes('sweet') || c.includes('beverage') || c.includes('drink');
              });
              upsellItem = dessertOrDrink || items[0];
            }
            if (!upsellItem) {
              const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
              const top = await Order.aggregate([
                {
                  $match: {
                    restaurantId: new mongoose.Types.ObjectId(restaurantId),
                    status: { $in: ['served', 'delivered'] },
                    createdAt: { $gte: sevenDaysAgo },
                  },
                },
                { $unwind: '$items' },
                { $group: { _id: '$items.menuItemId', c: { $sum: '$items.quantity' } } },
                { $sort: { c: -1 } },
                { $limit: 1 },
              ]);
              if (top.length > 0 && top[0]._id) {
                const one = await MenuItem.findById(top[0]._id).select('name').lean();
                if (one) upsellItem = one;
              }
            }
            if (upsellItem?.name) {
              serveBody = `How about a ${upsellItem.name} to finish? 🍮`;
            }
          } catch (_) {
            /* keep default body */
          }
          const pushCtxServe = await getOrderPushContext(order);
          sendPushForOrder(order._id, 'Enjoy your meal!', serveBody, {
            ...pushCtxServe,
            tag: 'serve-' + order._id,
            action: 'open_waiter_after_serve',
            orderNumber: order.orderNumber,
            restaurantId: order.restaurantId?.toString?.(),
          }).catch((err) => console.error('[push]', err.message));
        }
        if (order.status === 'out_for_delivery') {
          const pushCtxOfd = await getOrderPushContext(order);
          sendPushForOrder(order._id, 'Out for delivery', 'Your order is on the way.', pushCtxOfd)
            .catch((err) => console.error('[push]', err.message));
        }

        if (order.status === 'served' || order.status === 'delivered') {
          scheduleBrainCustomerMemoryUpdate(restaurantId, order);
        }
      } catch (bgErr) {
        console.error('[updateOrderStatus] deferred side-effects failed for', order?._id?.toString(), '—', bgErr?.message);
      }
    })();
    return;
  } catch (err) {
    next(err);
  }
}

/**
 * Name (or clear) the rider for a delivery run. This does NOT send the order out —
 * that is POST /orders/:id/dispatch. Pass `riderId: null` to unassign.
 */
export async function assignRider(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const hasRiderId = Object.prototype.hasOwnProperty.call(req.body || {}, 'riderId');
    const { riderId } = req.body || {};
    if (!hasRiderId) {
      return res.status(400).json({ error: 'riderId required (use null to unassign)' });
    }

    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    if (order.orderType !== 'delivery') {
      return res.status(400).json({ error: 'Only delivery orders can have a rider assigned' });
    }
    if (order.status === 'delivered' || order.status === 'cancelled') {
      return res.status(409).json({ error: `Cannot change the rider on a ${order.status} order` });
    }

    order.delivery = order.delivery || {};
    const previousName = order.delivery.riderName || null;
    const previousRiderId = order.delivery.riderId || null;
    const now = new Date();

    // Close the outgoing rider's history row before writing the new one. Orders that
    // predate riderHistory carry a riderId with no rows at all — synthesise the row so
    // reassigning a legacy order still records who had it first.
    if (order.delivery.riderId) {
      const history = order.delivery.riderHistory || [];
      const open = history.find((h) => !h.clearedAt);
      if (open) {
        open.clearedAt = now;
      } else {
        order.delivery.riderHistory = [
          ...history,
          {
            riderId: order.delivery.riderId,
            riderName: order.delivery.riderName,
            assignedAt: order.delivery.assignedAt || order.delivery.dispatchedAt || order.createdAt,
            clearedAt: now,
          },
        ];
      }
    }

    if (riderId === null) {
      order.delivery.riderId = undefined;
      order.delivery.riderName = undefined;
      order.delivery.assignedAt = undefined;
      order.delivery.assignedBy = undefined;
      await order.save();

      await recordOrderAudit({
        req, order, action: 'unassign_rider',
        changes: [{ field: 'delivery.riderName', from: previousName, to: null }],
      });

      if (previousRiderId) notifyRider(previousRiderId, 'unassigned', { order }).catch(() => {});
    } else {
      const rider = await Rider.findOne({ _id: riderId, restaurantId, isActive: true }).lean();
      if (!rider) {
        return res.status(404).json({ error: 'Rider not found' });
      }
      order.delivery.riderId = rider._id;
      order.delivery.riderName = rider.name;
      order.delivery.assignedAt = now;
      order.delivery.assignedBy = req.user?.id || undefined;
      order.delivery.riderHistory = [
        ...(order.delivery.riderHistory || []),
        { riderId: rider._id, riderName: rider.name, assignedAt: now },
      ];
      await order.save();

      await recordOrderAudit({
        req, order, action: 'assign_rider',
        changes: [{ field: 'delivery.riderName', from: previousName, to: rider.name }],
      });

      notifyRider(rider._id, 'assigned', { order }).catch(() => {});
      // A reassignment silently strands the previous rider otherwise.
      if (previousRiderId && String(previousRiderId) !== String(rider._id)) {
        notifyRider(previousRiderId, 'unassigned', { order }).catch(() => {});
      }
    }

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

/** Staff-side dispatch (Orders page / SpotMap). `force` sends out before the kitchen is ready. */
export async function dispatchOrderController(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const result = await dispatchDeliveryOrder(order, {
      by: 'staff',
      userId: req.user?.id || null,
      force: req.body?.force === true,
      req,
    });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error, ...(result.code && { code: result.code }) });
    }
    res.json(result.order);
  } catch (err) {
    next(err);
  }
}

// ---------- Split Bill ----------

export async function splitBill(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    const sessionId = req.params.sessionId;
    const { type, numSplits, itemAssignments } = req.body;

    const orders = await Order.find({
      restaurantId,
      sessionId,
      status: { $nin: ['cancelled', 'rejected'] },
    }).lean();

    if (!orders.length) return res.status(404).json({ error: 'No orders found for this session' });

    const allItems = [];
    for (const order of orders) {
      for (const item of order.items) {
        allItems.push({
          orderId: order._id,
          orderNumber: order.orderNumber,
          menuItemId: item.menuItemId,
          name: item.name,
          price: item.price,
          quantity: item.quantity,
          lineTotal: item.price * item.quantity,
          variantLabel: item.variantLabel || null,
        });
      }
    }

    const grandTotal = allItems.reduce((sum, i) => sum + i.lineTotal, 0);

    if (type === 'equal') {
      const splits = Math.max(2, Number(numSplits) || 2);
      const perPerson = Math.round((grandTotal / splits) * 100) / 100;
      const splitResults = [];
      for (let i = 0; i < splits; i++) {
        splitResults.push({ label: `Person ${i + 1}`, amount: perPerson });
      }
      const remainder = Math.round((grandTotal - perPerson * splits) * 100) / 100;
      if (remainder !== 0) splitResults[0].amount += remainder;

      return res.json({ type: 'equal', grandTotal, splits: splitResults });
    }

    if (type === 'by_item') {
      const assignments = itemAssignments || {};
      const personTotals = {};
      for (const item of allItems) {
        const key = item.menuItemId?.toString() || item.name;
        const person = assignments[key] || 'Unassigned';
        personTotals[person] = (personTotals[person] || 0) + item.lineTotal;
      }
      const splits = Object.entries(personTotals).map(([label, amount]) => ({
        label,
        amount: Math.round(amount * 100) / 100,
      }));
      return res.json({ type: 'by_item', grandTotal, splits, items: allItems });
    }

    return res.json({ type: 'summary', grandTotal, items: allItems });
  } catch (err) {
    next(err);
  }
}

/** POST body: { orderId, type: 'order' | 'bill' | 'kot', kotSequence? } — queues ESC/POS print job. */
export async function printOrderEscpos(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { type, orderId, kotSequence } = req.body || {};
    if (!orderId || !['order', 'bill', 'kot'].includes(type)) {
      return res.status(400).json({ error: 'orderId and type (order|bill|kot) required' });
    }
    const order = await Order.findOne({ _id: orderId, restaurantId }).lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const restaurant = await Restaurant.findById(restaurantId).select(PRINT_RESTAURANT_FIELDS).lean();
    const settings = restaurant?.settings || {};
    if (!settings.printerType || settings.printerType === 'none') {
      return res.status(400).json({ error: 'Printing is disabled in Settings → Printer' });
    }

    if (type === 'kot') {
      // Reprint logic: pick a snapshot from order.kotPrints[] if available.
      let items, sequence;
      const kotPrints = order.kotPrints || [];
      if (typeof kotSequence === 'number') {
        const entry = kotPrints.find((k) => k.sequence === kotSequence);
        if (!entry) return res.status(404).json({ error: `KOT #${kotSequence} not found` });
        items = entry.itemSnapshot;
        sequence = entry.sequence;
      } else if (kotPrints.length > 0) {
        const last = kotPrints[kotPrints.length - 1];
        items = last.itemSnapshot;
        sequence = last.sequence;
      }
      // If no prior KOT exists (e.g. user hits reprint before any auto-fire),
      // fall through to a fresh print of the current items.
      const result = await printOrderKOT(order, restaurant, {
        triggeredBy: 'manual-reprint',
        isReprint: kotPrints.length > 0,
        items,
        sequence,
        forceEnabled: true,
      });
      if (!result.printed) {
        return res.status(500).json({ error: `KOT print failed: ${result.reason}` });
      }
      return res.json({ ok: true, sequence: result.sequence });
    }

    const rounds = type === 'bill' ? await sessionRoundsFor(order, restaurantId) : null;
    const buf =
      type === 'bill'
        ? buildEscPosBillReceipt(order, restaurant, rounds ? { sessionOrders: rounds } : {})
        : buildEscPosOrderReceipt(order, restaurant);
    /**
     * Deliberately NOT area-routed: this is the manual Print/Reprint action —
     * the original bill already went to the table's area printer automatically
     * via printOrderReceipt (order create/settle) or markBillDone. A staffer
     * reprinting a lost or disputed bill needs it at the counter where they're
     * standing, not chasing it to a hall printer across the restaurant.
     */
    await queuePrintJob(restaurantId, buf, {
      type: 'receipt',
      printerKey: BILL_KEY,
      label: `${type === 'bill' ? 'Bill' : 'Receipt'} #${order.orderNumber || orderId}`,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/**
 * Every round on this order's table, oldest first — or null when the order is
 * not part of a table session.
 *
 * A dine-in bill covers the SESSION. Table 43 ordered three times on 23 Aug:
 * 310 + 78 + 20. Reprinting from the first round billed 310 and handed the
 * customer a slip 118 short of the 428 they actually paid, because settle uses
 * the session invoice while the reprint path used the single order.
 */
async function sessionRoundsFor(order, restaurantId) {
  if (!order?.sessionId) return null;
  const rounds = await Order.find({ restaurantId, sessionId: order.sessionId })
    .sort({ createdAt: 1 })
    .lean();
  return rounds.length > 1 ? rounds : null;
}

/** Raw ESC/POS bytes for Web Bluetooth printing from dashboard. Query: type=order|bill|kot (default order). */
export async function getOrderReceiptEscpos(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const rawType = req.query?.type;
    const type = ['bill', 'kot'].includes(rawType) ? rawType : 'order';
    const order = await Order.findOne({ _id: orderId, restaurantId }).lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const restaurant = await Restaurant.findById(restaurantId).select(PRINT_RESTAURANT_FIELDS).lean();

    let buf;
    if (type === 'bill') {
      const rounds = await sessionRoundsFor(order, restaurantId);
      buf = buildEscPosBillReceipt(order, restaurant, rounds ? { sessionOrders: rounds } : {});
    } else if (type === 'kot') {
      const kotPrints = order.kotPrints || [];
      const last = kotPrints[kotPrints.length - 1];
      buf = buildEscPosKOT(order, restaurant, {
        sequence: last ? last.sequence : 1,
        isReprint: !!last,
        items: last?.itemSnapshot,
      });
    } else {
      buf = buildEscPosOrderReceipt(order, restaurant);
    }

    res.set('Content-Type', 'application/octet-stream');
    res.set('Content-Disposition', `inline; filename="${type}-${order.orderNumber || orderId}.bin"`);
    res.send(Buffer.from(buf));
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /:restaurantId/orders/:orderId/kitchen-reject
 *
 * The kitchen giving a live ticket back: 86'd item, gas out, burnt it.
 *
 * Cancelling un-sells the order, so the ingredients it reserved have to go back
 * on the shelf — through `restoreOrderStock`, the same claimed, engine-routing
 * helper `rejectOrder` and `cancelOrder` use. Not a second restore path: this
 * codebase has exactly one way to move `Ingredient.currentStock`, and a bill is
 * owed exactly one whole-order restore however many ways it dies.
 */
export async function kitchenReject(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const { reason } = req.body;
    if (!reason || typeof reason !== 'string' || reason.trim().length === 0) {
      return res.status(400).json({ error: 'Reason is required' });
    }
    if (reason.length > 200) {
      return res.status(400).json({ error: 'Reason must be 200 characters or less' });
    }
    const order = await Order.findOneAndUpdate(
      { _id: orderId, restaurantId, status: { $in: ['received', 'preparing'] } },
      {
        $set: {
          status: 'cancelled',
          cancelledBy: 'kitchen',
          cancelReason: reason.trim(),
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (!order) {
      return res.status(404).json({ error: 'Order not found or cannot be rejected in current status' });
    }

    // Give the ingredients back. Non-fatal at this call site for the same reason
    // cancelOrder swallows it: the order is already cancelled above, so letting
    // the v2 engine's rethrow escape would 500 a rejection that already happened
    // and skip the socket emit below — leaving the board showing a ticket the
    // kitchen has stopped cooking. The failure is already durable by then
    // (applyOrderStock writes a stock_apply_failed alert before it rethrows).
    await restoreOrderStock(order, restaurantId, { performedBy: req.user?.id });

    const io = req.app.get('io');
    if (io) {
      await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);
    }
    // Push notification to customer
    const pushCtx = await getOrderPushContext(order);
    sendPushForOrder(order._id, 'Order cancelled', `Your order #${order.orderNumber} was cancelled: ${reason.trim()}`, pushCtx)
      .catch((err) => console.error('[push]', err.message));

    res.json({ ok: true, order: { _id: order._id, status: order.status, cancelledBy: order.cancelledBy, cancelReason: order.cancelReason } });
  } catch (err) {
    next(err);
  }
}

export async function bulkStatus(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderIds, status } = req.body;
    if (status !== 'preparing') {
      return res.status(400).json({ error: 'Bulk status only supports received → preparing' });
    }
    if (!Array.isArray(orderIds) || orderIds.length === 0) {
      return res.status(400).json({ error: 'orderIds array required' });
    }
    if (orderIds.length > 20) {
      return res.status(400).json({ error: 'Max 20 orders per bulk call' });
    }
    const io = req.app.get('io');
    const results = { updated: 0, failed: 0, errors: [] };

    for (const oid of orderIds) {
      try {
        const order = await Order.findOneAndUpdate(
          { _id: oid, restaurantId, status: 'received' },
          { $set: { status: 'preparing', preparingAt: new Date() }, $inc: { version: 1 } },
          { new: true }
        );
        if (!order) {
          results.failed++;
          results.errors.push({ orderId: oid, reason: 'not_found_or_wrong_status' });
          continue;
        }
        results.updated++;
        await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);
      } catch (err) {
        results.failed++;
        results.errors.push({ orderId: oid, reason: err.message });
      }
    }
    res.json({ ok: true, ...results });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /:restaurantId/orders/:orderId/cancel
 * Body: { password?: string, reason?: string }
 *
 * Settled-password gate:
 *   - An order is "settled" if order.payment.status === 'paid' OR its TableSession
 *     has payment.status === 'paid' (session was closed and billed).
 *   - If settled: password is required and must match the acting user's passwordHash
 *     (owner → Restaurant.owner.passwordHash, staff → Staff.passwordHash). Returns 403 otherwise.
 *   - If unsettled: cancel is allowed without a password (but password is still verified if provided).
 *
 * Guards:
 *   - Already cancelled / rejected → 400 "Order cannot be cancelled". Served / delivered
 *     orders remain cancellable (cancel/refund after bill-done); settled ones need the password.
 *   - Inventory restore is idempotent — only runs if order was not already cancelled.
 *
 * Auth: requireOwnerOrManager middleware must be applied before this controller.
 */
export async function cancelOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const { password, reason } = req.body || {};

    // 1. Load order, assert it belongs to this restaurant
    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    // 2. Guard: only already-cancelled / rejected orders can't be cancelled. Served /
    // delivered orders CAN still be cancelled (e.g. a cancel/refund after the bill was
    // marked done — markBillDone flips spot-map orders to 'served'). If the order or its
    // session is settled, step 4 below still requires the manager's account password.
    const TERMINAL = ['cancelled', 'rejected'];
    if (TERMINAL.includes(order.status)) {
      return res.status(400).json({ error: 'Order cannot be cancelled' });
    }

    // 3. Determine if settled
    let isSettled = order.payment?.status === 'paid';
    if (!isSettled && order.sessionId) {
      const session = await TableSession.findById(order.sessionId).select('payment').lean();
      if (session?.payment?.status === 'paid') {
        isSettled = true;
      }
    }

    // 4. Settled orders require a password
    if (isSettled) {
      if (!password || typeof password !== 'string' || !password.trim()) {
        return res.status(403).json({ error: 'Password required to cancel a settled order' });
      }

      // Look up the acting user's passwordHash: owner → Restaurant.owner.passwordHash, staff → Staff.passwordHash
      let passwordHash;
      if (req.user.role === 'owner') {
        const restaurant = await Restaurant.findById(req.user.restaurantId).select('owner.passwordHash').lean();
        passwordHash = restaurant?.owner?.passwordHash;
      } else {
        const staffDoc = await Staff.findById(req.user.id).select('passwordHash').lean();
        passwordHash = staffDoc?.passwordHash;
      }

      if (!passwordHash) {
        return res.status(403).json({ error: 'Unable to verify password' });
      }

      const valid = await comparePassword(password.trim(), passwordHash);
      if (!valid) {
        return res.status(401).json({ error: 'Incorrect password' });
      }
    }

    // 5. Cancel the order
    const prevStatus = order.status;
    order.status = 'cancelled';
    order.cancelReason = reason ? String(reason).trim().slice(0, 200) : 'Cancelled by manager';
    order.cancelledBy = req.user.role;
    order.cancelledAt = new Date();
    await order.save();

    await recordOrderAudit({
      req,
      order,
      action: 'cancel',
      changes: [{ field: 'status', from: prevStatus, to: 'cancelled' }],
      note: order.cancelReason || '',
    });

    // 6. Restore ingredient stock. Non-fatal AT THIS CALL SITE by design: the
    //    order is already saved as 'cancelled' above, so letting the v2 engine's
    //    deliberate rethrow escape would 500 a cancel that already happened —
    //    skipping the socket emit (7) and the session close / spot free (8),
    //    which leaves the table occupied forever. Catching hides nothing:
    //    applyOrderStock writes a stock_apply_failed InventoryAlert BEFORE it
    //    rethrows, so the durable record exists by the time we get here. Each
    //    caller decides — orderRound.service.js must NOT catch, because there
    //    the items have not reached the bill yet. Legacy is a no-op when the
    //    order has no Recipe.
    //
    //    Claimed, once per bill: a bill can die more than once. The drawer's
    //    Reject restores it, this cancel is still accepted afterwards, and on an
    //    aggregator order Dyno then reports 6 — three restores of one bill,
    //    which walked a carry bag from 100 up to 101. The per-item void and
    //    decrement restores below are NOT claimed: they restore many times for
    //    one order by design, and guarding them would silence all but the first.
    try {
      await withWholeOrderRestoreClaim(order, () =>
        routeOrderRestore(order, restaurantId, { performedBy: req.user?.id }));
    } catch (stockErr) {
      console.error('[cancelOrder] stock restore failed (order already cancelled):', stockErr?.message);
    }

    // 7. Emit socket update (safe — io may be null in tests)
    const io = req.app.get('io');
    if (io) {
      await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);
    }

    // 8. Free the spot. The spot grid marks a table occupied purely by an open
    // TableSession (endedAt: null), not by order status. So if cancelling this
    // order leaves the session with no billable orders (everything cancelled /
    // rejected), close the session — otherwise the spot stays "occupied" forever.
    if (order.sessionId) {
      const billableRemaining = await Order.countDocuments({
        restaurantId,
        sessionId: order.sessionId,
        status: { $nin: ['cancelled', 'rejected'] },
      });
      if (billableRemaining === 0) {
        const closedSession = await TableSession.findOneAndUpdate(
          { _id: order.sessionId, endedAt: null },
          {
            $set: {
              endedAt: new Date(),
              closedBy: req.user?.id?.toString() || req.user?.role || 'owner',
            },
          },
          { new: true }
        );
        // Tell the customer PWA the session ended (mirror markBillDone).
        if (closedSession && io && order.tableId) {
          io.of('/customer')
            .to(`table:${restaurantId}:${order.tableId}`)
            .emit('session:closed', {});
        }
      }
    }

    return res.status(200).json({ message: 'Order cancelled', order });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /restaurants/:restaurantId/orders/:orderId/customer
 *
 * Label an OPEN token — "blue shirt", a name, a phone — between punch and
 * settle. Flash POS tabs need this because nothing else can name an order
 * before settleCounterOrder captures the customer.
 *
 * Body: { customerName?, customerPhone? } — an empty string clears the field.
 *
 * Guards: order not found → 404 · already settled → 409
 *
 * Auth: requireTableMapOrBilling applied in the route.
 */
export async function updateOrderCustomer(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const order = await Order.findOne({ _id: req.params.orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (order.payment?.status === 'paid') {
      return res.status(409).json({ error: 'This order is already settled' });
    }

    if (req.body?.customerName !== undefined) {
      order.customerName = String(req.body.customerName || '').trim().slice(0, 100) || undefined;
    }
    if (req.body?.customerPhone !== undefined) {
      order.customerPhone = String(req.body.customerPhone || '').trim().slice(0, 20) || undefined;
    }

    await order.save();
    res.json({ order: order.toObject() });
  } catch (e) {
    next(e);
  }
}

/**
 * POST /restaurants/:restaurantId/orders/:orderId/round
 *
 * Flash POS "continue order": append a round of items to an OPEN counter token.
 * One token = one Order = one bill, so the token number and the bill are the
 * same object across every round and settle stays settleCounterOrder.
 *
 * Body: { items: [{ menuItemId, quantity, variantKey?, selectedModifiers?, instructions? }] }
 *
 * Guards (from addRoundToOrder):
 *   - order not found → 404
 *   - orderType !== 'counter' → 409
 *   - payment.status === 'paid' → 409
 *   - status cancelled/rejected → 409
 *   - empty items → 400
 *
 * Auth: requireTableMapOrBilling applied in the route (same gate as void/decrement).
 */
export async function addOrderRound(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const order = await Order.findOne({ _id: req.params.orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const restaurant = await Restaurant.findById(restaurantId).lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    let result;
    try {
      result = await addRoundToOrder(order, restaurant, {
        items: req.body?.items,
        skipKot: req.body?.skipKot === true,
      });
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      throw e;
    }

    res.json({ order: result.order.toObject() });

    // Printing and the socket fan-out run AFTER the response — the counter must
    // not wait on a printer. Exposed so tests can await it; production never does.
    res.roundSideEffects = (async () => {
      const printKot =
        restaurant.settings?.kot?.enabled !== false &&
        restaurant.settings?.kot?.printForTakeaway !== false &&
        req.body?.skipKot !== true;
      if (printKot) {
        try {
          await printOrderKOT(result.order, restaurant, {
            triggeredBy: 'auto-punch',
            // Only the new round goes to the kitchen — the earlier rounds were
            // already cooked and sent.
            items: result.addedItems.map((i) => ({
              name: i.name,
              quantity: i.quantity,
              variantLabel: i.variantLabel,
              modifiers: (i.selectedModifiers || []).map((m) => m.label),
              instructions: i.instructions,
            })),
          });
        } catch (e) {
          console.error('[round] KOT failed:', e.message);
        }
      }

      try {
        await printTokenSlip(result.order, restaurant, { items: result.addedItems });
      } catch (e) {
        console.error('[round] token slip failed:', e.message);
      }

      try {
        const io = req.app.get('io');
        emitToBoards(io, restaurantId, 'order:updated', result.order.toObject());
      } catch (e) {
        console.error('[round] socket emit failed:', e.message);
      }
    })();
  } catch (e) {
    next(e);
  }
}

/**
 * POST /restaurants/:restaurantId/orders/:orderId/settle
 *
 * Settle a pay-later COUNTER order: record payment and print the bill.
 * Mirrors the pay-&-punch block in createManualOrder and markBillDone in
 * table.controller.js.
 *
 * Body: { paymentMethod } | { paymentSplits } (+ optional manualDiscount)
 *
 * Guards:
 *   - orderType not in {counter, delivery} → 409
 *   - payment.status === 'paid' → 409 "Order already settled"
 *   - order not found → 404
 *
 * Auth: requireOrdersTableMap middleware applied in the route.
 */
export async function settleCounterOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;

    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    if (order.orderType !== 'counter' && order.orderType !== 'delivery') {
      return res.status(409).json({ error: 'Only counter/takeaway/delivery orders use per-order settle' });
    }

    if (order.payment?.status === 'paid') {
      return res.status(409).json({ error: 'Order already settled' });
    }

    // Customer details entered at settle (takeaway has no session to hold them).
    if (req.body?.customerName && !order.customerName) order.customerName = String(req.body.customerName).trim().slice(0, 100);
    if (req.body?.customerPhone && !order.customerPhone) order.customerPhone = String(req.body.customerPhone).trim().slice(0, 20);

    const restaurant = await Restaurant.findById(restaurantId).lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }

    const paymentMethodBody = req.body?.paymentMethod || null;
    const paymentSplitsBody = req.body?.paymentSplits || null;
    const manualDiscountBody = req.body?.manualDiscount || null;
    const loyaltyRedeemPointsBody = req.body?.loyaltyRedeemPoints != null
      ? Math.floor(Number(req.body.loyaltyRedeemPoints))
      : 0;
    const offerIdSettle = req.body?.offerId || null;
    const offerCodeSettle = req.body?.offerCode || null;

    // Mutual exclusivity: offer + other discount at the same time is disallowed.
    if ((offerIdSettle || offerCodeSettle) && (manualDiscountBody || loyaltyRedeemPointsBody > 0)) {
      return res.status(400).json({ error: 'Only one discount can be applied' });
    }

    // Offer resolution — BEFORE order is settled so 400 aborts cleanly.
    let settleAppliedOffer = undefined;
    let settleOfferDiscountAmount = 0;
    if (offerIdSettle || (offerCodeSettle && String(offerCodeSettle).trim())) {
      try {
        ({ appliedOffer: settleAppliedOffer, discountAmount: settleOfferDiscountAmount } = await resolveAppliedOffer({
          restaurantId,
          offerId: offerIdSettle,
          offerCode: offerCodeSettle,
          // Voided lines must not count toward offer eligibility or its base —
          // otherwise a voided combo component still "completes" the combo.
          items: (order.items || [])
            .filter((i) => !isItemVoided(i))
            .map((i) => ({ menuItemId: i.menuItemId, price: i.price, quantity: i.quantity })),
          subtotal: orderRawSubtotal(order),
        }));
      } catch (err) {
        if (err.status === 400) {
          return res.status(400).json({
            error: err.message,
            ...(err.missingComboItems && { missingComboItems: err.missingComboItems }),
          });
        }
        throw err;
      }
      // Set on order doc so computeSessionBill reads it via cappedOfferDiscountForOrder.
      order.appliedOffer = settleAppliedOffer;
    }

    const SPLIT_METHODS = ['cash', 'upi', 'card', 'online', 'manual'];

    // ---------- Loyalty redeem (before bill compute) ----------
    let loyaltyCustomer = null;
    let loyaltyPreview = null;
    const performedBy = { userId: req.user.id, name: req.user.name, role: req.user.role };

    const loyaltyEnabled =
      restaurant?.settings?.loyalty?.enabled === true &&
      hasPlanFeature(restaurant, 'loyaltyProgram');

    if (loyaltyRedeemPointsBody > 0 && loyaltyEnabled) {
      loyaltyCustomer = await resolveCustomer(restaurantId, {
        customerId: order.customerId,
        phone: order.customerPhone,
      });
      if (loyaltyCustomer) {
        // previewRedeem throws with .status 400 on insufficient balance.
        // Return 400 BEFORE committing the order paid.
        try {
          loyaltyPreview = previewRedeem(restaurant, loyaltyCustomer, loyaltyRedeemPointsBody, order.subtotal);
        } catch (previewErr) {
          if (previewErr.status === 400) {
            return res.status(400).json({ error: previewErr.message });
          }
          throw previewErr;
        }
        // Inject loyalty discount so computeSessionBill reduces the grandTotal.
        order.manualDiscount = {
          name: 'Loyalty redemption',
          discountType: 'fixed',
          type: 'fixed',
          value: loyaltyPreview.redeemAmount,
          amount: loyaltyPreview.redeemAmount,
        };
      }
    }
    // ---------- End loyalty redeem setup ----------

    // Apply any extra manual discount passed in the request body (only when no
    // loyalty discount was applied, so the two don't stack at this endpoint).
    if (manualDiscountBody && !loyaltyPreview) {
      order.manualDiscount = {
        name: manualDiscountBody.name,
        // Presets arrive as 'flat'/'percent' — normalize or the schema enum
        // rejects the save and the bill math applies ₹0.
        discountType: normalizeDiscountType(manualDiscountBody.type || manualDiscountBody.discountType),
        value: Number(manualDiscountBody.value) || 0,
        maxAmount: manualDiscountBody.maxAmount != null ? Number(manualDiscountBody.maxAmount) : undefined,
      };
    }

    // Auto-combos: re-price against current non-voided items so an edited/voided
    // cart settles at the right combo discount. Usage was already bumped at
    // creation, so no re-bump here.
    await recomputeAutoCombos(order);

    // Build a minimal session-like object so computeSessionBill can resolve
    // the manualDiscount field (it reads session?.manualDiscount).
    const sessionProxy = order.manualDiscount ? { manualDiscount: order.manualDiscount } : {};
    const gstRate = restaurant.settings?.gstRatePercent;
    const { grandTotal, manualDiscountAmount, offerDiscountTotal, roundOff: settleRoundOff } = computeSessionBill(sessionProxy, [order.toObject()], gstRate);

    // Persist the discounted total + discount onto the order so the Orders list,
    // order drawer, and analytics (all read order.total) reflect the discount —
    // not just payment.amount. Without this the Orders page shows the gross total.
    order.total = grandTotal;
    order.roundOff = settleRoundOff;
    order.discountAmount = Math.round(((manualDiscountAmount || 0) + (offerDiscountTotal || 0)) * 100) / 100;
    if (order.manualDiscount && manualDiscountAmount > 0) {
      order.manualDiscount.amount = manualDiscountAmount;
      order.markModified('manualDiscount');
    }

    // Parse splits (mirrors normalizeBillPaymentSplits in table.controller.js).
    let splits;
    if (Array.isArray(paymentSplitsBody) && paymentSplitsBody.length > 0) {
      splits = paymentSplitsBody
        .filter((r) => SPLIT_METHODS.includes(r?.method) && Number(r?.amount) > 0)
        .map((r) => ({ method: r.method, amount: Math.round(Number(r.amount) * 100) / 100 }));
    } else {
      const method = SPLIT_METHODS.includes(paymentMethodBody) ? paymentMethodBody : 'cash';
      splits = [{ method, amount: grandTotal }];
    }

    const primaryMethod = splits.length > 1 ? 'manual' : splits[0].method;

    const PAYMENT_METHOD_ENUM = ['cash', 'razorpay', 'cashfree', 'phonepe', 'paytm', 'manual'];
    order.payment = order.payment || {};
    order.payment.status = 'paid';
    order.payment.method = PAYMENT_METHOD_ENUM.includes(primaryMethod) ? primaryMethod : 'manual';
    order.payment.paidAt = new Date();
    order.payment.amount = grandTotal;
    order.payment.split = splits;
    // Top-level paymentMethod field supports cash/upi/card/online/manual.
    order.paymentMethod = primaryMethod;
    order.markModified('payment');

    // Settling a takeaway or delivery order is the moment the customer takes the
    // food, so close it — otherwise it sits on the pickup board until someone
    // taps Done, which is how a paid order ends up still 'received' hours later.
    //
    // A DIRECT counter punch is deliberately excluded: at a prepay counter the
    // bill is settled seconds after punching, before the food exists, so closing
    // there would pull the card off the board mid-cook. Dine-in is untouched —
    // markBillDone already serves the whole session.
    const TERMINAL_STATUSES = ['served', 'delivered', 'cancelled', 'rejected'];
    const closesOnSettle =
      restaurant?.flags?.settleClosesOrder === true &&
      (order.orderType === 'delivery' || (order.orderType === 'counter' && order.isTakeaway === true));
    if (closesOnSettle && !TERMINAL_STATUSES.includes(order.status)) {
      order.status = order.orderType === 'delivery' ? 'delivered' : 'served';
      order.servedAt = order.servedAt || new Date();
    }

    await order.save();

    await recordOrderAudit({
      req,
      order,
      action: 'settle',
      changes: [{ field: 'payment.status', from: 'unpaid', to: 'paid' }],
      note: `${order.paymentMethod || 'paid'} ₹${order.payment.amount ?? order.total}`,
    });

    // Best-effort: bump usageCount after successful save (mirrors createOrder).
    if (settleAppliedOffer?.offerId) {
      Offer.updateOne({ _id: settleAppliedOffer.offerId }, { $inc: { usageCount: 1 } }).catch(() => {});
      recordRedemption({
        restaurantId,
        offer: settleAppliedOffer,
        orderId: order._id,
        source: 'counter',
        customerPhone: order.customerPhone,
      }).catch(() => {});
    }

    // ---------- Loyalty post-save: commit redeem then earn ----------
    if (loyaltyPreview && loyaltyCustomer) {
      try {
        await commitRedeem({
          restaurant,
          customer: loyaltyCustomer,
          points: loyaltyPreview.points,
          orderId: order._id,
          performedBy,
        });
      } catch (_redeemErr) {
        // best-effort: if commit fails after order is saved paid, log but do not 500
        console.error('[settleCounterOrder] loyalty commitRedeem failed (order already saved paid):', _redeemErr.message);
      }
    }
    // Earn on net paid amount (post-redemption grandTotal). Best-effort.
    if (loyaltyEnabled) {
      if (!loyaltyCustomer && (order.customerId || order.customerPhone)) {
        loyaltyCustomer = await resolveCustomer(restaurantId, {
          customerId: order.customerId,
          phone: order.customerPhone,
        }).catch(() => null);
      }
      try {
        await creditLoyaltyPoints({
          restaurant,
          customer: loyaltyCustomer,
          amount: grandTotal,
          orderId: order._id,
          performedBy,
        });
      } catch (_earnErr) {
        // best-effort: earn failure must not block the settle response
      }
    }
    // ---------- End loyalty ----------

    // Respond as soon as the order is settled — the receipt print + e-bill are best-effort
    // side-effects (the print-agent queue is async anyway) and must not block the response.
    res.status(200).json(order);

    // K1 (#174): a settled counter order is finished with the kitchen. Soft, deferred.
    import('../services/kitchen/closeQueueForBilling.js')
      .then(({ closeQueueForBilling }) => closeQueueForBilling({ restaurantId, orderIds: [order._id] }))
      .catch((e) => console.error('[chef-queue] could not close queue entries on billing:', e.message));

    // Tell OTHER staff boards (SpotMap/TableMap lanes on other tills) this order
    // is now paid — without this they only learn via the 30s fallback poll.
    // Best-effort and outside settleSideEffects so it fires whether or not
    // print/e-bill are requested.
    emitOrderUpdatedWithQueuePosition(req.app.get('io'), restaurantId, order)
      .catch((e) => console.error('[settleCounterOrder] order:updated emit failed:', e.message));

    const ebillPhone = order.customerPhone || (req.body?.customerPhone ? String(req.body.customerPhone).trim() : '');
    const wantPrint = req.body?.print !== false;
    const wantEbill = !!(req.body?.sendEbill && ebillPhone && restaurant?.settings?.whatsapp?.ebillEnabled);
    // Exposed for tests to await; production is fire-and-forget.
    res.settleSideEffects = (async () => {
      try {
        if (wantPrint) await printOrderReceipt(order, restaurant);
      } catch (e) { console.error('[settleCounterOrder] receipt print failed (order settled):', e.message); }
      if (wantEbill) {
        try {
          if (!order.customerPhone) order.customerPhone = ebillPhone; // in-memory, for the PDF header
          const pdf = await buildOrderInvoiceBuffer(order, restaurant, restaurant.settings?.gstRatePercent);
          await setConsent(restaurantId, ebillPhone, 'in', 'orders_settle');
          sendEbillWhatsApp({ restaurant, customerPhone: ebillPhone, pdfBuffer: pdf, invoiceNumber: order.orderNumber, total: order.total })
            .catch((e) => console.error('[settleCounterOrder] e-bill whatsapp failed:', e.message));
        } catch (e) {
          console.error('[settleCounterOrder] e-bill build failed (order already settled):', e.message);
        }
      }
    })();
    return;
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/orders/:orderId/request-bill
 *
 * Fast POS "Send Bill": the cashier taps this once the diner asks for the bill —
 * splits punch from paid. Prints the bill (same template + printer routing as
 * settleCounterOrder's receipt) and stamps billRequestedAt so the order surfaces
 * on the Fast POS "awaiting payment" list; Settle still does the actual payment
 * recording, unchanged. Gated behind settings.fastPos.billOnRequest — a 404 (not
 * a 403) when it's off, so a store that never asked for this sees no trace of it,
 * the same way an unregistered route would 404.
 *
 * Idempotent on the timestamp (a re-tap does not move it — the sequence of who
 * asked for the bill first must not reshuffle), but NOT idempotent on the print:
 * every tap reprints, deliberately, so a cashier whose first copy got lost or
 * whose paper ran out can just tap it again.
 */
export async function requestOrderBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;

    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant || restaurant.settings?.fastPos?.billOnRequest !== true) {
      return res.status(404).json({ error: 'Not found' });
    }

    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    if (order.orderType !== 'counter' && order.orderType !== 'delivery') {
      return res.status(409).json({ error: 'Only counter/takeaway/delivery orders use Send Bill' });
    }
    if (order.payment?.status === 'paid') {
      return res.status(409).json({ error: 'Order already settled' });
    }

    order.billRequestedAt = order.billRequestedAt || new Date();
    await order.save();

    await printOrderReceipt(order, restaurant);

    const io = req.app.get('io');
    if (io) emitToBoards(io, restaurantId, 'order:updated', order.toObject());

    res.json({ ok: true, billRequestedAt: order.billRequestedAt });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/orders/:orderId/items/:itemId/cancel
 * Body: { reason?, reasonNote?, password? }
 *
 * Voids a single line item (whole line) — mirrors cancelOrder's settled-detection
 * and password gate. Restores recipe stock for that item (best-effort). Recomputes
 * order.subtotal + order.total via computeSessionBill.
 *
 * Guards:
 *   - Order not found → 404
 *   - Item not found → 404
 *   - Order already cancelled → 409
 *   - Item already voided → 409
 *   - Settled order without password → 403
 *
 * Auth: requireOwnerOrManager + requireActivePlan applied at route level.
 */
export async function voidOrderItem(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId, itemId } = req.params;
    const { password, reason, reasonNote, refund } = req.body || {};

    // 1. Load order, assert it belongs to this restaurant
    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    // 2. Find the item subdoc
    const item = order.items.id(itemId);
    if (!item) {
      return res.status(404).json({ error: 'Item not found' });
    }

    // 3. Guard: order already cancelled
    if (order.status === 'cancelled') {
      return res.status(409).json({ error: 'Cannot void item on a cancelled order' });
    }

    // 4. Guard: item already voided
    if (item.billAdjustment?.voided) {
      return res.status(409).json({ error: 'Item already voided' });
    }

    // 5. Determine if settled (mirrors cancelOrder)
    let isSettled = order.payment?.status === 'paid';
    if (!isSettled && order.sessionId) {
      const session = await TableSession.findById(order.sessionId).select('payment').lean();
      if (session?.payment?.status === 'paid') {
        isSettled = true;
      }
    }

    // 6. Settled orders require a password
    if (isSettled) {
      if (!password || typeof password !== 'string' || !password.trim()) {
        return res.status(403).json({ error: 'Password required to cancel an item on a settled order' });
      }

      // Look up the acting user's passwordHash: owner → Restaurant.owner.passwordHash, staff → Staff.passwordHash
      let passwordHash;
      if (req.user.role === 'owner') {
        const restaurant = await Restaurant.findById(req.user.restaurantId).select('owner.passwordHash').lean();
        passwordHash = restaurant?.owner?.passwordHash;
      } else {
        const staffDoc = await Staff.findById(req.user.id).select('passwordHash').lean();
        passwordHash = staffDoc?.passwordHash;
      }

      if (!passwordHash) {
        return res.status(403).json({ error: 'Unable to verify password' });
      }

      const valid = await comparePassword(password.trim(), passwordHash);
      if (!valid) {
        return res.status(401).json({ error: 'Incorrect password' });
      }
    }

    // 6b. Refund requested on a settled order (BUG-004) — a plain void (e.g. a
    // goodwill comp) needs nothing beyond the password check above; only the
    // stricter "customer gets money back" path needs the role gate. Meaningless
    // (and ignored) on an unsettled order — nothing was collected to give back.
    const refundRequested = isSettled && refund === true;
    if (refundRequested && req.user.role !== 'owner') {
      const r = await Restaurant.findById(restaurantId).select('settings.refundApproval.allowedRoles').lean();
      // Unset (the common case) falls back to owner/manager — same
      // one-source-of-truth pattern as settings.fastPos.openItemRoles above.
      const allowedRoles = r?.settings?.refundApproval?.allowedRoles?.length
        ? r.settings.refundApproval.allowedRoles
        : ['owner', 'manager'];
      if (!allowedRoles.includes(req.user.role)) {
        return res.status(403).json({
          error: 'Only a manager or higher can approve a refund. Void without a refund, or ask a manager.',
          code: 'REFUND_ROLE_REQUIRED',
        });
      }
    }

    // 7. Apply the void
    const validatedReason = isItemAdjustmentReason(reason) ? reason : 'cancelled';
    const trimmedNote = reasonNote ? String(reasonNote).trim().slice(0, 200) : undefined;
    // Snapshot the line's value BEFORE voiding — lineTotal() reads
    // isItemVoided() and returns 0 once billAdjustment.voided is set below.
    const refundAmount = refundRequested ? lineTotal(item) : undefined;

    item.billAdjustment = {
      voided: true,
      reason: validatedReason,
      reasonNote: trimmedNote,
      originalQty: item.quantity,
      originalPrice: item.price,
      adjustedBy: req.user.id,
      adjustedAt: new Date(),
      ...(refundRequested
        ? { refund: { amount: refundAmount, approvedBy: req.user.id, approvedAt: new Date() } }
        : {}),
    };

    // 8. Restore recipe stock (best-effort)
    try {
      // partial: true — a per-item void gives back recipe stock but not the
      // bill's packaging or its bill-scope rules, because the bill still exists.
      await routeOrderRestore(
        { _id: order._id, orderType: order.orderType, items: [item] },
        restaurantId,
        { performedBy: req.user?.id, partial: true },
      );
    } catch (stockErr) {
      // Non-fatal: log but do not block the void
      console.warn('[voidOrderItem] stock restore failed (non-fatal):', stockErr?.message);
    }

    // 9. Recompute subtotal + total via computeSessionBill
    //    Build a session-like proxy for manualDiscount (same pattern as settleCounterOrder).
    //    First re-price the stored offer against the remaining live items — the
    //    voided line must not keep earning its share of the discount.
    await recomputeAppliedOffer(order);
    await recomputeAutoCombos(order);
    const restaurantDoc = await Restaurant.findById(restaurantId).select('settings').lean();
    const gstRate = restaurantDoc?.settings?.gstRatePercent;
    const sessionProxy = order.manualDiscount ? { manualDiscount: order.manualDiscount } : {};
    const bill = computeSessionBill(sessionProxy, [order.toObject()], gstRate);

    order.subtotal = bill.rawSubtotal;
    order.total = bill.grandTotal;
    order.roundOff = bill.roundOff;

    order.markModified('items');
    await order.save();

    // A voided line changes the whole bill, and a session's rounds share ONE bill —
    // so re-bill the session and redistribute rather than taxing this round alone.
    if (order.sessionId) {
      await resyncSessionOrderTotals(restaurantId, order.sessionId, gstRate);
      const fresh = await Order.findById(order._id).select('total discountAmount').lean();
      if (fresh) { order.total = fresh.total; order.discountAmount = fresh.discountAmount; }
    }

    const refundNote = refundRequested ? `Refunded ₹${refundAmount}` : '';
    await recordOrderAudit({
      req,
      order,
      action: 'void_item',
      changes: [{ field: 'item', from: `${item.name}×${item.billAdjustment?.originalQty ?? item.quantity}`, to: 'voided' }],
      note: [trimmedNote, refundNote].filter(Boolean).join(' — '),
    });

    // 10. Emit socket update (safe — io may be null in tests)
    const io = req.app.get('io');
    if (io) {
      await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);
    }

    return res.status(200).json({ ok: true, order });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/orders/:orderId/items/:itemId/decrement
 * Remove ONE unit of an item (the "−" on the spot sheet — undo an accidental extra).
 * qty>1 → reduce by 1; qty==1 → pull the item, and cancel the round if it empties.
 * Restores exactly one unit of recipe stock. Settled orders require a password (mirrors void).
 */
export async function decrementOrderItem(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId, itemId } = req.params;
    const { password } = req.body || {};

    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const item = order.items.id(itemId);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    if (order.status === 'cancelled') return res.status(409).json({ error: 'Cannot edit a cancelled order' });
    if (item.billAdjustment?.voided) return res.status(409).json({ error: 'Item already voided' });

    // Settled orders require a password (mirrors voidOrderItem).
    let isSettled = order.payment?.status === 'paid';
    if (!isSettled && order.sessionId) {
      const session = await TableSession.findById(order.sessionId).select('payment').lean();
      if (session?.payment?.status === 'paid') isSettled = true;
    }
    if (isSettled) {
      if (!password || typeof password !== 'string' || !password.trim()) {
        return res.status(403).json({ error: 'Password required to edit a settled order' });
      }
      let passwordHash;
      if (req.user.role === 'owner') {
        const restaurant = await Restaurant.findById(req.user.restaurantId).select('owner.passwordHash').lean();
        passwordHash = restaurant?.owner?.passwordHash;
      } else {
        const staffDoc = await Staff.findById(req.user.id).select('passwordHash').lean();
        passwordHash = staffDoc?.passwordHash;
      }
      if (!passwordHash) return res.status(403).json({ error: 'Unable to verify password' });
      const valid = await comparePassword(password.trim(), passwordHash);
      if (!valid) return res.status(401).json({ error: 'Incorrect password' });
    }

    const fromQty = Number(item.quantity) || 0;
    const itemName = item.name;

    // Restore exactly one unit of recipe stock (best-effort — never blocks the edit).
    try {
      await routeOrderRestore(
        { _id: order._id, orderType: order.orderType, items: [{ ...item.toObject(), quantity: 1 }] },
        restaurantId,
        { performedBy: req.user?.id, partial: true },
      );
    } catch (stockErr) {
      console.warn('[decrementOrderItem] stock restore failed (non-fatal):', stockErr?.message);
    }

    let removedItem = false;
    if (fromQty > 1) {
      item.quantity = fromQty - 1;
    } else {
      // Last unit — pull the line cleanly (no struck-through leftover row).
      order.items.pull(item._id);
      removedItem = true;
    }

    // If the round now has no live items, cancel the empty round so it drops off the spot.
    const hasLiveItems = order.items.some((it) => !it.billAdjustment?.voided);
    const cancelledEmpty = removedItem && !hasLiveItems;
    if (cancelledEmpty) {
      order.status = 'cancelled';
      order.cancelledAt = new Date();
      order.cancelReason = 'Removed last item (−)';
    }

    // Read once — the session resync below needs the same rate.
    const restaurantDoc = await Restaurant.findById(restaurantId).select('settings').lean();
    const decGstRate = restaurantDoc?.settings?.gstRatePercent;

    // Recompute subtotal + total (unless the whole round was cancelled).
    if (!cancelledEmpty) {
      // Re-price the stored offer against the remaining live items first.
      await recomputeAppliedOffer(order);
      await recomputeAutoCombos(order);
      const gstRate = decGstRate;
      const sessionProxy = order.manualDiscount ? { manualDiscount: order.manualDiscount } : {};
      const bill = computeSessionBill(sessionProxy, [order.toObject()], gstRate);
      order.subtotal = bill.rawSubtotal;
      order.total = bill.grandTotal;
      order.roundOff = bill.roundOff;
    }

    order.markModified('items');
    await order.save();

    // Same rule as a void: the session's rounds share one bill.
    if (order.sessionId) {
      await resyncSessionOrderTotals(restaurantId, order.sessionId, decGstRate);
      const fresh = await Order.findById(order._id).select('total discountAmount').lean();
      if (fresh) { order.total = fresh.total; order.discountAmount = fresh.discountAmount; }
    }

    await recordOrderAudit({
      req,
      order,
      action: 'void_item',
      changes: [{ field: 'item', from: `${itemName}×${fromQty}`, to: removedItem ? (cancelledEmpty ? 'round cancelled' : 'removed') : `${itemName}×${item.quantity}` }],
      note: 'decrement (−) one unit',
    });

    const io = req.app.get('io');
    if (io) await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);

    // Free the spot — same rule as cancelOrder's step 8, and needed for the same
    // reason: the spot grid marks a table occupied purely by an open TableSession
    // (endedAt: null), not by order status. cancelOrder already closed the session
    // when a cancel left no billable orders; this decrement path never did, so a
    // captain removing the table's only item via "−" left the session open
    // FOREVER — invisible on the spot map (no live orders, looks free), but still
    // `endedAt: null` in the database, which is all the midnight token-rollover
    // sweep checks. Confirmed live at Jalaram 2026-09-08/09: exactly this table
    // was rolled into the next business day and silently took token #1, so the
    // day's visible numbering started at #2 — a phantom table nobody could see
    // had taken the slot.
    if (cancelledEmpty && order.sessionId) {
      const billableRemaining = await Order.countDocuments({
        restaurantId,
        sessionId: order.sessionId,
        status: { $nin: ['cancelled', 'rejected'] },
      });
      if (billableRemaining === 0) {
        const closedSession = await TableSession.findOneAndUpdate(
          { _id: order.sessionId, endedAt: null },
          { $set: { endedAt: new Date(), closedBy: req.user?.id?.toString() || req.user?.role || 'owner' } },
          { new: true }
        );
        if (closedSession && io && order.tableId) {
          io.of('/customer')
            .to(`table:${restaurantId}:${order.tableId}`)
            .emit('session:closed', {});
        }
      }
    }

    return res.status(200).json({ ok: true, order, removedItem, cancelledEmpty });
  } catch (err) {
    next(err);
  }
}

/** POST /restaurants/:restaurantId/orders/:orderId/reconcile — owner/manager only. */
export async function reconcileOrderController(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const order = await Order.findOne({ _id: req.params.orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const restaurant = await Restaurant.findById(restaurantId).select('settings').lean();

    let result;
    try {
      result = await reconcileOrder(order, restaurant, req.body || {});
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      throw e;
    }
    await result.order.save();

    if (req.body?.sendKot && result.addedItems.length) {
      try {
        const full = await Restaurant.findById(restaurantId).lean();
        await printOrderKOT(result.order, full, { triggeredBy: 'reconcile', onlyItems: result.addedItems.map((i) => i._id) });
      } catch (e) { console.warn('[reconcile] KOT failed (non-fatal):', e?.message); }
    }

    await recordOrderAudit({ req, order: result.order, action: 'reconcile', changes: result.changes, note: req.body?.note || '' });

    const io = req.app.get('io');
    if (io) {
      const payload = result.order.toObject();
      emitToBoards(io, restaurantId, 'order:updated', payload);
      io.of('/customer').to(`order:${req.params.orderId}`).emit('order:updated', payload);
    }

    return res.status(200).json({ order: result.order, delta: result.delta });
  } catch (err) { next(err); }
}

/** GET /restaurants/:restaurantId/orders/:orderId/audit — owner/manager only. */
export async function getOrderAudit(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const rows = await OrderAudit.find({ restaurantId, orderId: req.params.orderId }).sort({ createdAt: -1 }).lean();
    return res.json(rows);
  } catch (err) { next(err); }
}

/**
 * POST /restaurants/:restaurantId/orders/:orderId/move-to-table
 * Convert a takeaway / counter order into a dine-in order on a free table (#9, KYC).
 *
 * A customer who ordered to take away decides to sit down. Rather than voiding and
 * re-punching — which loses the token, the kitchen ticket and the elapsed time — the
 * order is attached to a table and continues as a normal dine-in bill.
 *
 * Counter orders deliberately carry no TableSession, so this has to create (or join)
 * one; that session is what the table map, the bill and the settle sheet all read.
 *
 * Deliberately does NOT re-price. Zone pricing can make the same dish cost more in
 * the AC section, but the customer was already quoted and the food may already be
 * cooking — silently raising the bill because they sat down would be indefensible.
 *
 * Guards: not found → 404 · already dine-in or delivery → 400 · settled or
 * cancelled → 409 · table missing/inactive → 404 · table occupied → 409
 */
export async function moveOrderToTable(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const { tableId } = req.body || {};

    if (!tableId || !mongoose.Types.ObjectId.isValid(String(tableId))) {
      return res.status(400).json({ error: 'tableId is required' });
    }

    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (order.orderType === 'delivery') {
      return res.status(400).json({ error: 'Delivery orders cannot be moved to a table' });
    }
    if (order.orderType === 'dine_in' && order.sessionId) {
      return res.status(400).json({ error: 'This order is already on a table' });
    }
    if (['cancelled', 'rejected'].includes(order.status)) {
      return res.status(409).json({ error: 'This order was cancelled' });
    }
    // A settled bill must not move — the money is already reconciled against the
    // counter, and re-opening it on a table would double-count at day close.
    if (order.payment?.status === 'paid') {
      return res.status(409).json({ error: 'This bill is already settled' });
    }

    const table = await Table.findOne({ _id: tableId, restaurantId });
    if (!table || table.isActive === false) {
      return res.status(404).json({ error: 'Table not found' });
    }

    const now = new Date();
    let session = await TableSession.findOne({ restaurantId, tableId: table._id, endedAt: null });
    if (session) {
      // Occupied. Merging into someone else's running bill is not what "move to a
      // free table" means, and would hand this order's total to another party.
      return res.status(409).json({ error: `${table.name || 'That table'} is already occupied` });
    }

    session = await TableSession.create({
      restaurantId,
      tableId: table._id,
      startedAt: now,
      lastActivityAt: now,
      ...(order.customerName ? { customerName: order.customerName } : {}),
      ...(order.customerPhone ? { customerPhone: order.customerPhone } : {}),
    });

    order.orderType = 'dine_in';
    order.tableType = 'dine_in';
    order.isTakeaway = false;
    order.tableId = table._id;
    order.tableNumber = table.tableNumber;
    order.tableLabel = table.label || undefined;
    order.sessionId = session._id;
    await order.save();

    const io = req.app.get('io');
    const fresh = order.toObject();
    // Dashboard + KDS both key off these, and the spot map needs the table to flip
    // to occupied without a refresh.
    emitToBoards(io, restaurantId, 'order:updated', fresh);
    io?.to(`restaurant:${restaurantId}`).emit('table:updated', { tableId: String(table._id) });

    res.json({ ok: true, order: fresh, sessionId: session._id, tableNumber: table.tableNumber });
  } catch (err) {
    next(err);
  }
}
