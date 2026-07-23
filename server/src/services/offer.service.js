import Offer from '../models/Offer.js';
import MenuItem from '../models/MenuItem.js';
import { isOfferLiveNow } from './offerTiming.js';
import { clearPriceOverrideCache } from './offerPrice.service.js';
import { getActiveComboOffers, clearComboOfferCache } from './comboCache.service.js';

const bad = (m) => {
  const e = new Error(m);
  e.status = 400;
  return e;
};

/**
 * Validate + build + create an Offer for a restaurant. Shared by the per-branch
 * controller (offer.controller.js:createOffer) and the chain-group fan-out path.
 *
 * @param {string|mongoose.Types.ObjectId} restaurantId
 * @param {object} body - raw request body (label, type, value, ...)
 * @param {object} [actor] - req.user, currently unused but accepted for future auditing
 * @returns {Promise<Offer>}
 * @throws {Error} err with err.status=400 on validation failure
 */
export async function createOfferForRestaurant(restaurantId, body, actor) {
  const { label, type, value, minOrderAmount, code, itemIds, startAt, endAt, maxUses, comboItems, comboPrice, priceOverrides, dailyWindow, days } = body;

  if (!label || !type || !startAt || !endAt) {
    throw bad('label, type, startAt, endAt required');
  }
  if (!['percentage', 'fixed', 'combo', 'price_override'].includes(type)) {
    throw bad('type must be percentage, fixed, combo, or price_override');
  }

  const offerData = {
    restaurantId,
    label: String(label).trim().slice(0, 200),
    type,
    minOrderAmount: minOrderAmount != null ? Number(minOrderAmount) : undefined,
    code: code != null && String(code).trim() ? String(code).trim().slice(0, 50) : undefined,
    itemIds: Array.isArray(itemIds) && itemIds.length > 0 ? itemIds : undefined,
    startAt: new Date(startAt),
    endAt: new Date(endAt),
    isActive: true,
    maxUses: maxUses != null ? Math.max(0, Number(maxUses)) : undefined,
  };

  if (dailyWindow && (dailyWindow.start != null || dailyWindow.end != null)) {
    offerData.dailyWindow = { start: Number(dailyWindow.start), end: Number(dailyWindow.end) };
  }
  if (Array.isArray(days) && days.length) {
    offerData.days = days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  }

  if (type === 'price_override') {
    if (!Array.isArray(priceOverrides) || priceOverrides.length === 0) {
      throw bad('Price override needs at least one dish with a new price');
    }
    for (const entry of priceOverrides) {
      if (!entry.itemId) {
        throw bad('Price override needs at least one dish with a new price');
      }
      const np = Number(entry.newPrice);
      if (!Number.isFinite(np) || np < 0) {
        throw bad('Price override needs at least one dish with a new price');
      }
    }
    offerData.priceOverrides = priceOverrides.map((e) => ({
      itemId:   e.itemId,
      newPrice: Number(e.newPrice),
    }));
  } else if (type === 'combo') {
    if (!Array.isArray(comboItems) || comboItems.length < 2 || comboItems.length > 6) {
      throw bad('combo requires 2–6 comboItems');
    }
    if (comboPrice == null || Number(comboPrice) <= 0) {
      throw bad('comboPrice required and must be > 0');
    }
    const itemObjIds = comboItems.map((ci) => ci.itemId);
    const menuItems = await MenuItem.find({ _id: { $in: itemObjIds }, restaurantId }).select('_id name price').lean();
    if (menuItems.length !== new Set(itemObjIds.map(String)).size) {
      throw bad('All comboItems must belong to this restaurant');
    }
    const byId = new Map(menuItems.map((m) => [m._id.toString(), m]));
    let sumIndividual = 0;
    const resolvedComboItems = comboItems.map((ci) => {
      const m = byId.get(ci.itemId.toString?.() ?? ci.itemId);
      const qty = Math.max(1, parseInt(ci.qty, 10) || 1);
      sumIndividual += (m?.price ?? 0) * qty;
      return { itemId: ci.itemId, qty, name: m?.name ?? ci.name ?? '' };
    });
    if (Number(comboPrice) >= sumIndividual) {
      throw bad(`comboPrice must be less than sum of individual prices (₹${sumIndividual})`);
    }
    offerData.comboItems = resolvedComboItems;
    offerData.comboPrice = Number(comboPrice);
    offerData.value = sumIndividual - Number(comboPrice);
  } else {
    if (value == null || Number.isNaN(Number(value))) {
      throw bad('value required for percentage/fixed offers');
    }
    if (type === 'percentage' && (value < 0 || value > 100)) {
      throw bad('percentage value must be 0–100');
    }
    if (type === 'fixed' && value < 0) {
      throw bad('fixed value must be >= 0');
    }
    offerData.value = Number(value);
  }

  const offer = await Offer.create(offerData);
  if (offer.type === 'price_override') clearPriceOverrideCache();
  if (offer.type === 'combo') clearComboOfferCache();
  return offer;
}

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

/**
 * Auto-detect and stack all beneficial combos over a cart. Each item unit is
 * allocated to at most one combo set (greedy: highest per-set saving first),
 * so overlapping combos (e.g. "4 Pizza" vs "Onion+Corn") never double-count an
 * item. Non-beneficial combos (saving <= 0, e.g. a price-override already beats
 * the combo price) are skipped. Prices used are the CART line prices, so
 * price_override is honoured — same basis as computeOfferDiscount.
 *
 * Pure: no DB, no time-window checks (caller passes already-live combos).
 *
 * @param {Array<{_id, label, comboPrice, comboItems:Array<{itemId, qty}>}>} comboOffers
 * @param {Array<{menuItemId, price, quantity}>} items
 * @returns {{ appliedCombos: Array<{offerId, label, comboPrice, sets, discountAmount}>, totalDiscount: number }}
 */
/**
 * DB-backed combo resolution: fetch live combos for the restaurant, then allocate.
 * `excludeOfferId` drops one combo from the auto layer — used when that combo is
 * already carried in the single manual `appliedOffer` slot (e.g. a legacy order,
 * or a combo passed explicitly as the manual offer), so it isn't counted twice.
 */
export async function resolveOrderCombos(restaurantId, items, excludeOfferId = null) {
  let comboOffers = await getActiveComboOffers(restaurantId);
  if (excludeOfferId) {
    const ex = String(excludeOfferId);
    comboOffers = comboOffers.filter((o) => String(o._id) !== ex);
  }
  return resolveAutoCombos(comboOffers, items);
}

/**
 * Re-price an order's appliedCombos against its remaining LIVE (non-voided)
 * items — called after void/decrement/edit so a combo can't outlive the items
 * that earned it. Parallels recomputeAppliedOffer for the manual offer slot.
 * Excludes any combo sitting in the manual appliedOffer slot (no double count).
 */
export async function recomputeAutoCombos(order) {
  if (!order) return;
  const liveItems = (order.items || [])
    .filter((it) => it?.billAdjustment?.voided !== true)
    .map((it) => ({ menuItemId: it.menuItemId, price: it.price, quantity: it.quantity }));
  const { appliedCombos } = await resolveOrderCombos(
    order.restaurantId, liveItems, order.appliedOffer?.offerId || null);
  order.appliedCombos = appliedCombos;
  if (typeof order.markModified === 'function') order.markModified('appliedCombos');
}

export function resolveAutoCombos(comboOffers, items) {
  const availQty = new Map();   // itemIdStr -> remaining quantity
  const unitPrice = new Map();  // itemIdStr -> unit line price
  for (const it of items || []) {
    const key = it?.menuItemId != null ? String(it.menuItemId) : null;
    if (!key) continue;
    availQty.set(key, (availQty.get(key) || 0) + (Number(it.quantity) || 0));
    if (!unitPrice.has(key)) unitPrice.set(key, Number(it.price) || 0);
  }

  const candidates = [];
  for (const offer of comboOffers || []) {
    if (!Array.isArray(offer?.comboItems) || offer.comboItems.length === 0) continue;
    const req = new Map(); // itemIdStr -> requiredQty per set
    let ok = true;
    for (const ci of offer.comboItems) {
      const idStr = ci?.itemId != null ? String(ci.itemId) : null;
      if (!idStr) { ok = false; break; }
      req.set(idStr, (req.get(idStr) || 0) + (ci.qty || 1));
    }
    if (!ok) continue;
    let setPrice = 0;
    for (const [idStr, q] of req) setPrice += (unitPrice.get(idStr) || 0) * q;
    const perSetSaving = setPrice - (Number(offer.comboPrice) || 0);
    if (perSetSaving <= 0) continue;
    candidates.push({
      offerId: String(offer._id),
      label: offer.label || 'Combo',
      comboPrice: Number(offer.comboPrice) || 0,
      req,
      perSetSaving,
    });
  }

  const canForm = (req) => {
    for (const [idStr, q] of req) if ((availQty.get(idStr) || 0) < q) return false;
    return true;
  };
  // Deterministic: saving desc, then offerId asc.
  const rank = () => candidates
    .filter((c) => canForm(c.req))
    .sort((a, b) => (b.perSetSaving - a.perSetSaving) || (a.offerId < b.offerId ? -1 : 1));

  const claimed = new Map();
  let next = rank();
  while (next.length > 0) {
    const c = next[0];
    for (const [idStr, q] of c.req) availQty.set(idStr, availQty.get(idStr) - q);
    const cur = claimed.get(c.offerId)
      || { offerId: c.offerId, label: c.label, comboPrice: c.comboPrice, sets: 0, discountAmount: 0 };
    cur.sets += 1;
    cur.discountAmount += c.perSetSaving;
    claimed.set(c.offerId, cur);
    next = rank();
  }

  const appliedCombos = [...claimed.values()].map((c) => ({
    offerId: c.offerId,
    label: c.label,
    comboPrice: c.comboPrice,
    sets: c.sets,
    discountAmount: Math.round(c.discountAmount * 100) / 100,
  }));
  const totalDiscount = Math.round(
    appliedCombos.reduce((s, c) => s + c.discountAmount, 0) * 100) / 100;
  return { appliedCombos, totalDiscount };
}
