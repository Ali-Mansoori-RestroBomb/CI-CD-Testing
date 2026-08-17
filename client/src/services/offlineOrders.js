import { idbAll } from './offlineDb.js';
import { readCache } from './offlineCache.js';
import { isDeadLettered } from './offlineOutbox.js';

/**
 * Orders punched while offline, shaped like real orders so the Orders list can
 * render them alongside the synced ones.
 *
 * They exist ONLY in the outbox until the device reconnects, so without this the
 * Orders page denied orders the counter had just taken and printed. The spot map
 * has always overlaid them (useSpotMapData.withOfflineOrders); this is the same
 * idea for the list, and the two read the same outbox so they cannot disagree.
 */

/** menuItemId → name, from a cached /menu/order-items payload (array or {items}). */
export function menuNameIndex(menuData) {
  const items = Array.isArray(menuData) ? menuData : (menuData?.items || []);
  const byId = {};
  for (const mi of items) byId[String(mi._id ?? mi.id)] = mi.name;
  return byId;
}

/**
 * Resolve a queued op's items for display.
 *
 * The punch payload carries menuItemId/quantity/price but NO name — the server
 * stamps `name` from the menu when it saves. Offline there is no server, so the
 * name comes from the cached menu; an item missing from that cache degrades to
 * "Item" rather than rendering a blank row.
 */
export function opItems(op, nameById = {}) {
  return (op?.payload?.items || []).map((it) => ({
    name: it.name || nameById[String(it.menuItemId)] || 'Item',
    quantity: Number(it.quantity) || 1,
    price: Number(it.price) || 0,
    menuItemId: it.menuItemId,
    variantLabel: it.variantLabel,
  }));
}

/**
 * One outbox op → an order-shaped row.
 *
 * `_id` is the tmp- id the optimistic punch response already uses, so a row keyed
 * by it stays stable, and `offlineQueued` lets the UI mark it as not-yet-synced.
 *
 * NOTE: `total` is the sum of the lines the device holds. Modifier price
 * adjustments are stripped from the punch payload (the server re-resolves them),
 * so an order whose add-ons carry a price shows a total that is low until it
 * syncs. Same arithmetic the spot map has always used — deliberately not guessed at
 * here, because a wrong number in a money column is worse than an honest pending one.
 */
export function opToOrder(op, nameById = {}) {
  const items = opItems(op, nameById);
  const body = op?.payload || {};
  return {
    _id: `tmp-${op.clientOpId}`,
    clientOpId: op.clientOpId,
    // No server number until this replays — the device reference is what the slip says.
    orderNumber: null,
    tokenNumber: null,
    offlineRef: op.ref || null,
    status: 'received',
    orderType: body.orderType || (body.tableId ? 'dine_in' : 'counter'),
    isTakeaway: body.isTakeaway === true,
    tableNumber: body.tableNumber ?? undefined,
    items,
    total: items.reduce((s, i) => s + i.price * i.quantity, 0),
    customerName: body.customerName,
    customerPhone: body.customerPhone,
    payment: { status: body.paymentMethod ? 'paid' : 'unpaid', method: body.paymentMethod || null },
    createdAt: op.clientTs,
    offlineQueued: true,
  };
}

/**
 * Every still-pending offline order, newest last.
 *
 * Dead-lettered ops are excluded: we have stopped sending those, so showing them
 * as live orders would promise a sync that is never coming.
 */
export async function queuedOrders(restaurantId) {
  let ops = [];
  try { ops = await idbAll('outbox'); } catch { return []; }
  const creates = ops.filter((o) => o?.opType === 'create_order' && !isDeadLettered(o));
  if (!creates.length) return [];

  let nameById = {};
  if (restaurantId) {
    try { nameById = menuNameIndex(await readCache(`/restaurants/${restaurantId}/menu/order-items`)); }
    catch { /* no cached menu — names fall back to "Item" */ }
  }
  return creates
    .map((op) => opToOrder(op, nameById))
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}
