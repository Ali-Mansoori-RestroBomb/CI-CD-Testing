// client/src/pages/owner/spotmap/fastPay.js
//
// The one-tap payment chips in Super Flash's cart footer.
//
// Shape, chosen deliberately over settling on the chip tap itself: the chip
// ARMS a method and the existing Pay button confirms. Two taps instead of four,
// and a mis-tap costs nothing — tapping the armed chip again disarms it. A chip
// that settled on its own tap would make a stray thumb a real bill, reversible
// only by a void, which is an owner-or-manager action.
//
// Pay keeps its whole existing job. With nothing armed it opens SettleSheet
// exactly as it does today, which is still the only way to split a bill, apply
// a manual discount, enter a promo code, show the UPI QR or capture a customer.
// The chips are a shortcut for the common single-method sale, not a replacement.

/** The methods a chip may arm. `card` and `split` stay in the sheet: card needs
 *  a terminal reference and split needs amounts, neither of which a chip can
 *  collect. These strings are SettleSheet's own (SettleSheet.jsx METHOD_LABELS). */
const CHIP_METHODS = ['cash', 'upi'];

/**
 * Which chips this store shows. Empty unless `flags.fastPayChips` is on, so the
 * footer is byte-identical at every store that has not opted in.
 * @param {object} restaurant
 * @returns {string[]}
 */
export function fastPayMethods(restaurant) {
  return restaurant?.flags?.fastPayChips === true ? [...CHIP_METHODS] : [];
}

/**
 * Tapping a chip: arm it, or disarm if it was already armed.
 * @param {string|null} armed  currently armed method
 * @param {string} tapped
 * @returns {string|null}
 */
export function nextArmedMethod(armed, tapped) {
  return armed === tapped ? null : tapped;
}

/**
 * What the Pay button does.
 *
 * `sheet` is the fallback for everything this shortcut does not cover, and it
 * is deliberately the fallback for a stale `armed` at a store whose flag has
 * since gone off — a store that never opted in must never settle without the
 * sheet, whatever is left in component state.
 *
 * @param {{ restaurant: object, armed: string|null, isEmpty?: boolean }} input
 * @returns {{ kind: 'none' } | { kind: 'sheet' } | { kind: 'punch', paymentMethod: string }}
 */
export function resolvePayAction({ restaurant, armed, isEmpty = false }) {
  if (isEmpty) return { kind: 'none' };
  const allowed = fastPayMethods(restaurant);
  if (armed && allowed.includes(armed)) return { kind: 'punch', paymentMethod: armed };
  return { kind: 'sheet' };
}
