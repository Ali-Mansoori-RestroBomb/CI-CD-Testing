import Offer from '../models/Offer.js';
import { isOfferLiveNow } from './offerTiming.js';

const bad = (m) => {
  const e = new Error(m);
  e.status = 400;
  return e;
};

/**
 * Resolve and validate an offer, computing the discount amount.
 *
 * @param {{ restaurantId, offerId?, offerCode?, items: Array<{menuItemId, price, quantity}>, subtotal: number }} opts
 * @returns {{ appliedOffer: { offerId, code?, label, discountAmount }, discountAmount: number }}
 * @throws {Error} err with err.status=400 on invalid/ineligible offer. Does NOT bump usageCount.
 */
export async function resolveAppliedOffer({ restaurantId, offerId, offerCode, items, subtotal }) {
  const now = new Date();
  const q = { restaurantId, isActive: true, startAt: { $lte: now }, endAt: { $gte: now } };
  if (offerId) {
    q._id = offerId;
  } else {
    q.code = String(offerCode).trim();
  }
  const offer = await Offer.findOne(q).lean();
  if (!offer) throw bad('Invalid or expired offer code');
  // Daily-window / days filter (date query already passed; check IST time-of-day)
  if (!isOfferLiveNow(offer, now)) throw bad('Invalid or expired offer code');
  if (offer.maxUses != null && (offer.usageCount || 0) >= offer.maxUses)
    throw bad('This offer has reached its usage limit');

  const result = computeOfferDiscount(offer, items, subtotal);
  if (!result.eligible) {
    if (result.reason === 'combo_config') throw bad('Invalid combo offer configuration');
    if (result.reason === 'combo_missing') {
      const e = bad('Combo requires all items in cart with sufficient quantity');
      e.missingComboItems = result.missingComboItems;
      throw e;
    }
    // min_order
    throw bad(result.minOrder ? `This offer requires a minimum order of ₹${result.minOrder}` : 'Offer not applicable to this order');
  }
  const { discountAmount } = result;

  return {
    appliedOffer: {
      offerId: offer._id,
      code: offer.code || undefined,
      label: offer.label,
      discountAmount,
    },
    discountAmount,
  };
}

/**
 * Pure discount math for an offer against a set of cart items — no time-window,
 * usage-count, or DB checks. Used by resolveAppliedOffer (which throws on
 * ineligibility) and by recomputeAppliedOffer (void/decrement re-pricing,
 * which treats ineligibility as discount 0).
 *
 * @returns {{ eligible: boolean, discountAmount: number,
 *             reason?: 'min_order'|'combo_missing'|'combo_config',
 *             minOrder?: number, missingComboItems?: Array }}
 */
export function computeOfferDiscount(offer, items, subtotal) {
  let applicableSubtotal = subtotal;
  if (Array.isArray(offer.itemIds) && offer.itemIds.length > 0) {
    const idSet = new Set(offer.itemIds.map((id) => id.toString()));
    applicableSubtotal = items
      .filter((i) => i.menuItemId && idSet.has(i.menuItemId.toString()))
      .reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.quantity) || 0), 0);
  }

  const minOrder = Number(offer.minOrderAmount) || 0;
  if (applicableSubtotal < minOrder)
    return { eligible: false, reason: 'min_order', minOrder, discountAmount: 0 };

  let discountAmount = 0;

  if (offer.type === 'combo') {
    if (!Array.isArray(offer.comboItems) || offer.comboItems.length === 0)
      return { eligible: false, reason: 'combo_config', discountAmount: 0 };
    // Aggregate cart quantities per menu item — the same item can arrive split
    // across multiple cart lines (e.g. added twice at Fast POS).
    const cartQty = new Map();
    const cartPrice = new Map();
    for (const oi of items) {
      const key = oi.menuItemId?.toString();
      if (!key) continue;
      cartQty.set(key, (cartQty.get(key) || 0) + (Number(oi.quantity) || 0));
      if (!cartPrice.has(key)) cartPrice.set(key, Number(oi.price) || 0);
    }
    const missingComboItems = [];
    let comboSets = Infinity;
    for (const ci of offer.comboItems) {
      const ciIdStr = ci.itemId.toString();
      const requiredQty = ci.qty || 1;
      const haveQty = cartQty.get(ciIdStr) || 0;
      if (haveQty < requiredQty) {
        missingComboItems.push({ name: ci.name || 'Required item', requiredQty });
      } else {
        comboSets = Math.min(comboSets, Math.floor(haveQty / requiredQty));
      }
    }
    if (missingComboItems.length > 0) {
      return { eligible: false, reason: 'combo_missing', missingComboItems, discountAmount: 0 };
    }
    const comboItemTotal = offer.comboItems.reduce((s, ci) => {
      const price = cartPrice.get(ci.itemId.toString()) || 0;
      return s + price * (ci.qty || 1);
    }, 0);
    // The discount applies once per COMPLETE combo set in the cart: 4× toast +
    // 4× chai with a toast+chai combo = 4 sets, each at the combo price.
    if (!Number.isFinite(comboSets) || comboSets < 1) comboSets = 1;
    discountAmount = Math.max(0, comboItemTotal - (Number(offer.comboPrice) || 0)) * comboSets;
  } else if (offer.type === 'percentage') {
    discountAmount = Math.round((applicableSubtotal * Math.min(100, Math.max(0, Number(offer.value) || 0))) / 100);
  } else if (offer.type === 'fixed') {
    discountAmount = Math.min(Number(offer.value) || 0, applicableSubtotal);
  } else {
    // price_override (applied automatically per item) or any unknown type carries
    // no cart-level discount — never let an undefined value reach Math.min (→ NaN).
    discountAmount = 0;
  }

  // Final guard: a bad/undefined field must never produce NaN, which would fail
  // the Order's total / payment.amount / appliedOffer.discountAmount number casts.
  discountAmount = Number.isFinite(discountAmount) ? Math.max(0, Math.min(discountAmount, subtotal)) : 0;

  return { eligible: true, discountAmount };
}

/**
 * Re-price an order's stored appliedOffer against its remaining LIVE (non-voided)
 * items — called after void/decrement so a stale discount can't outlive the items
 * that earned it (e.g. 50% on ₹1000, void ₹500 → old code kept ₹500 off → total ₹0;
 * a voided combo component no longer completes the combo).
 *
 * Deliberately skips time-window/usage checks: the offer was valid when applied;
 * editing the order later (even after the offer window closed) must not
 * invalidate it — only resize it. If the Offer doc was deleted, the stored
 * amount is left as-is (computeSessionBill still caps it at the live subtotal).
 */
export async function recomputeAppliedOffer(order) {
  if (!order?.appliedOffer?.offerId) return;
  const offer = await Offer.findById(order.appliedOffer.offerId).lean();
  if (!offer) return;
  const liveItems = (order.items || [])
    .filter((it) => it?.billAdjustment?.voided !== true)
    .map((it) => ({ menuItemId: it.menuItemId, price: it.price, quantity: it.quantity }));
  const liveSubtotal = liveItems.reduce(
    (s, it) => s + (Number(it.price) || 0) * (Number(it.quantity) || 0), 0);
  const result = computeOfferDiscount(offer, liveItems, liveSubtotal);
  order.appliedOffer.discountAmount = result.eligible ? result.discountAmount : 0;
  if (typeof order.markModified === 'function') order.markModified('appliedOffer');
}
