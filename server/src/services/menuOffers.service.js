/**
 * menuOffers.service.js
 *
 * Turns live Offer docs into display cards for the customer PWA's menu strip.
 * Pure — no DB, no clock. Callers pass offers already filtered to "live now"
 * and a Map of the restaurant's menu items.
 *
 * One card per thing a customer can act on, NOT one card per Offer doc:
 *   combo          → one card, "add all these items"
 *   price_override → one card PER overridden dish, "add this dish at ₹X"
 *   percentage|fixed → one card, "apply this code"
 *
 * Pricing note: wasPrice/savings are computed from each item's effective price
 * (`offerPrice ?? price`), which is what `resolveAutoCombos` will charge — a
 * happy-hour dish sitting inside a combo must not be counted at its list price
 * or the strip advertises a saving the bill never delivers. These figures ignore
 * AC zone markup; they are a fallback, and the PWA recomputes from
 * `getEffectivePrice` (the same function that sets the cart line price) whenever
 * it can resolve every item locally.
 */

/** Effective unit price of a menu item — the price-override overlay wins when lower. */
function effectivePrice(item) {
  const base = Number(item?.price) || 0;
  const op = item?.offerPrice != null ? Number(item.offerPrice) : null;
  return op != null && op < base ? op : base;
}

const isSellable = (item) => !!item && item.isAvailable !== false && item.availableNow !== false;

function comboCard(offer, itemsById) {
  const lines = [];
  let wasPrice = 0;
  let available = true;

  for (const ci of offer.comboItems || []) {
    const id = String(ci.itemId);
    const item = itemsById.get(id);
    // A combo pointing at a deleted dish can never be completed — drop the card
    // rather than render one that always fails at checkout.
    if (!item) return null;
    const qty = Math.max(1, Number(ci.qty) || 1);
    wasPrice += effectivePrice(item) * qty;
    if (!isSellable(item)) available = false;
    lines.push({ menuItemId: id, name: item.name || ci.name || '', qty, imageUrl: item.imageUrl || undefined });
  }
  if (lines.length === 0) return null;

  const price = Number(offer.comboPrice) || 0;
  return {
    id: String(offer._id),
    kind: 'combo',
    label: offer.label,
    price,
    wasPrice,
    savings: Math.max(0, wasPrice - price),
    available,
    items: lines,
  };
}

function dealCards(offer, itemsById) {
  const out = [];
  for (const po of offer.priceOverrides || []) {
    const id = String(po.itemId);
    const item = itemsById.get(id);
    if (!item) continue;
    const price = Number(po.newPrice) || 0;
    const wasPrice = Number(item.price) || 0;
    // An "offer" that costs more than the menu price is a misconfiguration, not a deal.
    if (wasPrice <= price) continue;
    out.push({
      // Namespaced: one Offer doc can produce several deal cards.
      id: `${offer._id}:${id}`,
      kind: 'deal',
      label: item.name || offer.label,
      offerLabel: offer.label,
      price,
      wasPrice,
      savings: wasPrice - price,
      available: isSellable(item),
      items: [{ menuItemId: id, name: item.name || '', qty: 1, imageUrl: item.imageUrl || undefined }],
    });
  }
  return out;
}

function codeCard(offer) {
  return {
    id: String(offer._id),
    kind: 'code',
    label: offer.label,
    offerType: offer.type,
    value: Number(offer.value) || 0,
    code: offer.code || undefined,
    minOrderAmount: offer.minOrderAmount ?? undefined,
    available: true,
    items: [],
  };
}

/**
 * @param {Array<object>} liveOffers - Offer docs already filtered to live-now
 * @param {Map<string, object>} itemsById - menu items keyed by string id, carrying
 *        `price`, optional `offerPrice`, `isAvailable`, `availableNow`, `name`, `imageUrl`
 * @returns {Array<object>} display cards, combos first, then deals, then codes
 */
export function buildMenuOffers(liveOffers, itemsById) {
  const combos = [];
  const deals = [];
  const codes = [];

  for (const offer of liveOffers || []) {
    if (offer.type === 'combo') {
      const card = comboCard(offer, itemsById);
      if (card) combos.push(card);
    } else if (offer.type === 'price_override') {
      deals.push(...dealCards(offer, itemsById));
    } else {
      codes.push(codeCard(offer));
    }
  }

  // Biggest saving first within each group — the strip scrolls horizontally and
  // only the first card or two are on screen when the menu loads.
  const bySavings = (a, b) => b.savings - a.savings;
  combos.sort(bySavings);
  deals.sort(bySavings);
  return [...combos, ...deals, ...codes];
}

/** The only offer types the cart's promo-code box can actually honour. */
export const APPLYABLE_OFFER_TYPES = ['percentage', 'fixed'];
