/**
 * Flash POS "continue order" — append a round of items to an OPEN counter token.
 *
 * One token = one Order = one bill. The token number, the order and the bill are
 * the same object for the tab's whole life, which is why settleCounterOrder needs
 * no changes: settling a token tab is settling one counter order, exactly as it
 * always was.
 */
import { buildOrderItems } from './orderItems.service.js';
import { deductRecipeStock } from './inventory.service.js';
import { computeSessionBill } from './sessionBill.service.js';
import { resolveOrderCombos } from './offer.service.js';
import { buildWaveProgress } from '../utils/waveProgress.js';

const err = (status, message) => Object.assign(new Error(message), { status });

const isVoided = (item) => item?.billAdjustment?.voided === true;

/**
 * @param {import('mongoose').Document} order  A counter Order doc (mutated + saved)
 * @param {object} restaurant                  Lean restaurant (settings + plan)
 * @param {object} payload
 * @param {Array}  payload.items               Raw cart lines for this round
 * @returns {Promise<{ order, addedItems: Array, roundSeq: number }>}
 */
export async function addRoundToOrder(order, restaurant, { items } = {}) {
  if (order.orderType !== 'counter') throw err(409, 'Only counter/token orders take rounds');
  if (order.payment?.status === 'paid') throw err(409, 'This token is already settled');
  if (order.status === 'cancelled' || order.status === 'rejected') throw err(409, 'This token is closed');
  if (!Array.isArray(items) || items.length === 0) throw err(400, 'No items to add');

  const restaurantId = order.restaurantId;
  const roundSeq = (Number(order.roundSeq) || 1) + 1;

  // 1. Price the new lines through the SAME path a punch uses.
  const { orderItems: newLines } = await buildOrderItems({
    restaurant,
    restaurantId,
    items,
    zone: null, // counter/takeaway is always base zone
  });

  // 2. Stock first — a failure here must abort before the items reach the bill.
  await deductRecipeStock(
    newLines.map((i) => ({ menuItemId: i.menuItemId, quantity: i.quantity })),
    restaurantId,
    { orderId: order._id, referenceType: 'order' },
  );

  // 3. Append, each line stamped with the round it arrived in.
  const addedItems = [];
  for (const line of newLines) {
    order.items.push({ ...line, roundSeq });
    addedItems.push(order.items[order.items.length - 1]);
  }
  order.roundSeq = roundSeq;
  order.markModified('items');

  // 4. Recompute over the FULL item list. Preset charges are percentages of the
  //    subtotal, so a stale amount would undercharge; combos can now span rounds.
  const liveSubtotal = order.items
    .filter((i) => !isVoided(i))
    .reduce((sum, i) => sum + (Number(i.price) || 0) * (Number(i.quantity) || 0), 0);

  const adhocCharges = (order.charges || []).filter((c) => c.source === 'adhoc');
  const presetCharges = (restaurant?.settings?.charges || [])
    .filter((c) => c.enabled !== false && (c.autoApplyTo === 'all' || c.autoApplyTo === 'takeaway'))
    .map((c) => ({
      name: c.name,
      amount: c.type === 'percent' ? Math.round(liveSubtotal * (Number(c.value) || 0)) / 100 : (Number(c.value) || 0),
      source: 'preset',
    }));
  order.charges = [...presetCharges, ...adhocCharges];

  const { appliedCombos } = await resolveOrderCombos(
    restaurantId,
    order.items
      .filter((i) => !isVoided(i))
      .map((i) => ({ menuItemId: i.menuItemId, price: i.price, quantity: i.quantity })),
    order.appliedOffer?.offerId || null,
  );
  order.appliedCombos = appliedCombos?.length ? appliedCombos : undefined;

  const bill = computeSessionBill({}, [order.toObject()], restaurant?.settings?.gstRatePercent);
  order.subtotal = bill.rawSubtotal;
  order.total = bill.grandTotal;

  // 5. A token that was already plated has to go back in the queue, or the
  //    kitchen never sees the new round.
  const railMode = restaurant?.settings?.kitchen?.railModeEnabled === true;
  if (order.status === 'ready' || order.status === 'served') {
    order.status = railMode ? 'preparing' : 'received';
    order.readyAt = undefined;
  }
  if (railMode) {
    const waves = buildWaveProgress(order.items, restaurant.settings.kitchen);
    if (waves?.length) order.waveProgress = waves;
  }

  await order.save();
  return { order, addedItems, roundSeq };
}
