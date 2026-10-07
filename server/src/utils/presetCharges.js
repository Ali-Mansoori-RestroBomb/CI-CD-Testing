/**
 * Preset charges an outlet set to apply by themselves ("Packaging 10%" on every
 * takeaway). One rule for every order path that auto-applies them — the staff punch
 * and the kiosk — so the two cannot drift. The kiosk quotes the same figure on its
 * cart (customer-pwa/src/kiosk/kioskTotals.js: `kioskPresetCharges`) — change the
 * two together.
 *
 * @param {object[]} settingsCharges  restaurant.settings.charges
 * @param {'takeaway'|'delivery'|'dine_in'} chargeType  which presets this order gets
 * @param {number} subtotal  item subtotal a percent preset is taken of
 * @returns {{ name: string, amount: number, source: 'preset' }[]}
 */
export function autoPresetCharges(settingsCharges, chargeType, subtotal) {
  return (settingsCharges || [])
    .filter((c) => c && c.enabled !== false && (c.autoApplyTo === 'all' || c.autoApplyTo === chargeType))
    .map((c) => ({
      name: c.name,
      amount: c.type === 'percent' ? Math.round(subtotal * (Number(c.value) || 0)) / 100 : (Number(c.value) || 0),
      source: 'preset',
    }));
}
