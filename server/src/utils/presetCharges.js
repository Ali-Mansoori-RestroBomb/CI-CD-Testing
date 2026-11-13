/**
 * Preset charges an outlet set to apply by themselves ("Packaging 10%" on every
 * takeaway). One rule for every order path that auto-applies them — the staff punch,
 * the add-items round and the kiosk — so they cannot drift. The kiosk quotes the
 * same figure on its cart (customer-pwa/src/kiosk/kioskTotals.js:
 * `kioskPresetCharges`) — change the two together.
 *
 * Three kinds: `flat` (value in rupees), `percent` (value % of the item subtotal,
 * rounded to paise) and `slab` (a fixed amount picked by the item subtotal — Benne
 * Podi's "1–100 → ₹10, 101–150 → ₹15 … 901–2000 → ₹100" packaging card).
 *
 * @param {object[]} settingsCharges  restaurant.settings.charges
 * @param {'takeaway'|'delivery'|'dine_in'} chargeType  which presets this order gets
 * @param {number} subtotal  item subtotal (before GST) the charge is measured on
 * @returns {{ name: string, amount: number, source: 'preset' }[]}
 */
export function autoPresetCharges(settingsCharges, chargeType, subtotal) {
  return (settingsCharges || [])
    .filter((c) => c && c.enabled !== false && (c.autoApplyTo === 'all' || c.autoApplyTo === chargeType))
    .map((c) => ({ name: c.name, amount: presetAmount(c, subtotal), source: 'preset' }));
}

/**
 * Which presets an EXISTING order gets when its bill is re-priced (a later round
 * on a token). It must be the set the order was punched with, or a round quietly
 * changes the charges: a kiosk dine-in token used to pick up the takeaway
 * packaging the moment a captain added a round from the POS.
 *
 * Mirrors the two punch rules in order.controller.js: the kiosk charges by the
 * customer's dine-in / takeaway choice; a staff counter punch charges as takeaway.
 *
 * @param {{ orderType?: string, intake?: string, isTakeaway?: boolean }} order
 * @returns {'takeaway'|'delivery'|'dine_in'}
 */
export function presetChargeTypeForOrder(order) {
  if (order?.orderType === 'delivery') return 'delivery';
  if (order?.orderType !== 'counter') return 'dine_in';
  if (order?.intake === 'kiosk') return order?.isTakeaway === true ? 'takeaway' : 'dine_in';
  return 'takeaway';
}

/** What one preset comes to on this subtotal. */
export function presetAmount(c, subtotal) {
  if (c.type === 'percent') return Math.round(subtotal * (Number(c.value) || 0)) / 100;
  if (c.type === 'slab') return slabAmount(c.slabs, subtotal);
  return Number(c.value) || 0;
}

/**
 * The amount of the first slab whose `upTo` the subtotal does not exceed
 * (boundaries inclusive: 100 is in "1–100", 100.5 is in "101–150"). Above the
 * last slab the last amount still applies — a big parcel is never packed for free.
 * A zero subtotal pays nothing.
 */
export function slabAmount(slabs, subtotal) {
  const s = Number(subtotal) || 0;
  const sorted = (slabs || [])
    .filter((x) => Number.isFinite(Number(x?.upTo)) && Number.isFinite(Number(x?.amount)))
    .map((x) => ({ upTo: Number(x.upTo), amount: Number(x.amount) }))
    .sort((a, b) => a.upTo - b.upTo);
  if (s <= 0 || sorted.length === 0) return 0;
  const hit = sorted.find((x) => s <= x.upTo);
  return (hit || sorted[sorted.length - 1]).amount;
}
