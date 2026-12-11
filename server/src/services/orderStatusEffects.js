import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import { calculateETA } from './eta.service.js';
import { sendPushForOrder, getOrderPushContext } from './push.service.js';
import { sendOrderWhatsApp } from './whatsapp.service.js';

/**
 * Shared status-transition side effects for `received → preparing → ready`,
 * extracted verbatim from `order.controller.js:updateOrderStatus` so the
 * unified KDS tap routes (`kds.controller.js`) and the legacy
 * `PATCH .../orders/:orderId/status` route cannot drift (spec
 * 2026-10-07-unified-kds-design §2.4, fix round 1 items 2-3).
 *
 * `updateOrderStatus` keeps its own byte-for-byte behaviour: it still computes
 * `preparingAt` itself and decides whether to touch `update.estimatedTime`;
 * this module only supplies the ETA NUMBER and the deferred push/WhatsApp
 * send, exactly as that handler used to compute them inline.
 */

/**
 * ETA for a `received → preparing` transition. `undefined` when there are no
 * items to estimate from — mirrors the original inline
 * `if (preUpdateOrder?.items?.length) { ... }` guard, so a caller that only
 * sets `update.estimatedTime` when this is defined reproduces that guard
 * exactly.
 *
 * MUST be computed and written in the SAME update as the status flip
 * (`$set.estimatedTime` alongside `$set.status`) so it is actually persisted,
 * not merely emitted — a separate write would race a concurrent tap.
 *
 * @param {string|import('mongoose').Types.ObjectId} restaurantId
 * @param {Array<{menuItemId?: any}>} [items]
 * @returns {Promise<number|undefined>}
 */
export async function computePreparingEta(restaurantId, items) {
  if (!items?.length) return undefined;
  const menuItemIds = [...new Set(items.map((i) => i.menuItemId).filter(Boolean))];
  const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId })
    .select('_id prepTime')
    .lean();
  const prepTimeByItem = Object.fromEntries(menuItems.map((m) => [m._id.toString(), m.prepTime ?? 10]));
  const orderItemsWithPrepTime = items.map((i) => ({
    menuItemId: i.menuItemId,
    prepTime: prepTimeByItem[i.menuItemId?.toString()] ?? 10,
  }));
  return calculateETA(restaurantId, orderItemsWithPrepTime);
}

/**
 * Deferred (fire-and-forget) push + WhatsApp alerts for an order that just
 * became `preparing` or `ready`. Callers run this AFTER responding and after
 * the write that set `order.status` has committed — `order` must be the
 * post-write document (it reads `order.status`, `order.estimatedTime`,
 * `order.tokenNumber`, `order.customerPhone`, etc.).
 *
 * Does not swallow its own errors — callers decide whether a failure here
 * should propagate (as `updateOrderStatus`'s surrounding try/catch already
 * expects) or be logged and dropped (as the KDS tap routes' `afterWrite`
 * does, since by the time this runs the write has already committed and
 * nothing here may turn a successful tap into a 500).
 *
 * @param {string|import('mongoose').Types.ObjectId} restaurantId
 * @param {object} order  post-write order (doc or plain object)
 */
export async function sendStatusTransitionAlerts(restaurantId, order) {
  if (order.status === 'preparing') {
    const etaMin = order.estimatedTime != null ? Number(order.estimatedTime) : 15;
    const pushCtxPreparing = await getOrderPushContext(order);
    sendPushForOrder(order._id, 'Order preparing', `Your order is being prepared. Ready in ~${etaMin} min.`, pushCtxPreparing)
      .catch((err) => console.error('[push]', err.message));
    const restaurant = await Restaurant.findById(restaurantId).select('name settings.whatsappOrderAlerts').lean();
    if (restaurant?.settings?.whatsappOrderAlerts && order.customerPhone) {
      sendOrderWhatsApp(order.customerPhone, restaurant.name, order.orderNumber, 'preparing', etaMin, order.checkNumber, order.tokenNumber)
        .catch((err) => console.error('[whatsapp] order alert failed:', err.message));
    }
  }
  if (order.status === 'ready') {
    const pushCtxReady = await getOrderPushContext(order);
    const readyTitle = order.tokenNumber ? `Token #${order.tokenNumber} ready!` : 'Order ready';
    const readyBody = order.orderType === 'counter'
      ? `Token #${order.tokenNumber || order.orderNumber} is ready! Pick up at counter.`
      : 'Your order is ready and being prepared to serve.';
    sendPushForOrder(order._id, readyTitle, readyBody, pushCtxReady)
      .catch((err) => console.error('[push]', err.message));
    const restaurant = await Restaurant.findById(restaurantId).select('name settings.whatsappOrderAlerts').lean();
    if (restaurant?.settings?.whatsappOrderAlerts && order.customerPhone) {
      sendOrderWhatsApp(order.customerPhone, restaurant.name, order.orderNumber, 'ready', undefined, order.checkNumber, order.tokenNumber)
        .catch((err) => console.error('[whatsapp] order alert failed:', err.message));
    }
  }
}
