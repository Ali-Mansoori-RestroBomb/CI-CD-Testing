/**
 * Flash POS "continue order" — append a round of items to an OPEN counter token.
 *
 * One token = one Order = one bill. The token number, the order and the bill are
 * the same object for the tab's whole life, which is why settleCounterOrder needs
 * no changes: settling a token tab is settling one counter order, exactly as it
 * always was.
 */
import { autoPresetCharges, presetChargeTypeForOrder } from '../utils/presetCharges.js';
import Order from '../models/Order.js';
import { buildOrderItems } from './orderItems.service.js';
import { routeOrderDeduction } from './v2/stockRouter.js';
import { computeSessionBill } from './sessionBill.service.js';
import { resyncSessionOrderTotals } from './sessionTotals.service.js';
import { resolveOrderCombos } from './offer.service.js';
import { buildWaveProgress } from '../utils/waveProgress.js';

const err = (status, message) => Object.assign(new Error(message), { status });

const isVoided = (item) => item?.billAdjustment?.voided === true;

/**
 * @param {import('mongoose').Document} order  A counter Order doc (mutated + saved)
 * @param {object} restaurant                  Lean restaurant (settings + plan)
 * @param {object} payload
 * @param {Array}  payload.items               Raw cart lines for this round
 * @param {boolean} [payload.skipKot]          Round rung with "Skip KOT" ticked
 * @returns {Promise<{ order, addedItems: Array, roundSeq: number }>}
 */
export async function addRoundToOrder(order, restaurant, { items, skipKot = false } = {}) {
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

  // 2. Stock first — a failure here aborts before the items reach the bill.
  //    True ON V2 ONLY: applyOrderStock rethrows. The legacy path still cannot
  //    throw, so for an outlet that has not been cut over this abort remains
  //    aspirational — which is what the original version of this comment
  //    claimed unconditionally, and why it was wrong. Do not restate it
  //    unconditionally here. This is one of the three deduction call sites in
  //    the slice that deliberately do NOT catch — the other two are the qty-bump
  //    and added-line deductions in orderReconcile.service.js. Punch and cancel
  //    do catch, because there the order is already committed.
  //    partial: true — a round joins a bill that already paid for its packaging
  //    and its bill-scope rules at punch, so neither engine charges them again.
  await routeOrderDeduction(
    { _id: order._id, orderType: order.orderType, items: newLines },
    restaurantId,
    { referenceType: 'order', partial: true },
  );

  // 3. Append, each line stamped with the round it arrived in.
  const addedItems = [];
  for (const line of newLines) {
    order.items.push({ ...line, roundSeq });
    addedItems.push(order.items[order.items.length - 1]);
  }
  order.roundSeq = roundSeq;
  order.markModified('items');
  // A token punched with "Skip KOT" is hidden from the kitchen board. A round the
  // kitchen DOES have to cook brings it back — otherwise that food is never made (#313).
  if (!skipKot && order.kotSkipped) order.kotSkipped = false;

  // 4. Recompute over the FULL item list. Preset charges are percentages of the
  //    subtotal, so a stale amount would undercharge; combos can now span rounds.
  const liveSubtotal = order.items
    .filter((i) => !isVoided(i))
    .reduce((sum, i) => sum + (Number(i.price) || 0) * (Number(i.quantity) || 0), 0);

  const adhocCharges = (order.charges || []).filter((c) => c.source === 'adhoc');
  //    Re-priced as the token was punched: a kiosk dine-in token never takes the
  //    takeaway presets (packaging) just because a captain added a round.
  const presetCharges = autoPresetCharges(
    restaurant?.settings?.charges,
    presetChargeTypeForOrder(order),
    liveSubtotal,
  );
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
  order.roundOff = bill.roundOff;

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

  // A round belongs to a session's single bill, so the tax is charged once over
  // every round — not once per round, which drifts by up to a rupee per round.
  // Redistribute the session total across its rounds and re-read this one.
  if (order.sessionId) {
    await resyncSessionOrderTotals(order.restaurantId, order.sessionId, restaurant?.settings?.gstRatePercent);
    const fresh = await Order.findById(order._id).select('total discountAmount').lean();
    if (fresh) { order.total = fresh.total; order.discountAmount = fresh.discountAmount; }
  }

  return { order, addedItems, roundSeq };
}
