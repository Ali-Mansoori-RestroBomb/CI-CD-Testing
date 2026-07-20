// PARITY: keep byte-identical to the server/client/pwa copies — zone-size-pricing plan.
export function roundRupee(n) { return Math.round(Number(n) || 0); }
export function applyMarkup(base, m) {
  if (!m) return base;
  return m.type === 'percent' ? roundRupee(base * (1 + (Number(m.value) || 0) / 100)) : base + (Number(m.value) || 0);
}
export function resolveZonePrice(row, { zone, mode = 'inherit', globalZoneCfg } = {}) {
  const base = Number(row?.price) || 0;
  if (!zone || mode === 'none') return base;
  if (mode === 'explicit') {
    const hit = (row?.zonePrices || []).find((z) => z.zone === zone);
    return hit ? (Number(hit.price) || 0) : base;
  }
  return applyMarkup(base, globalZoneCfg?.[zone]); // inherit
}

/** Zone-aware add-on price. Follows the ITEM's zone mode: legacy items (null
 *  mode) honour explicit option zonePrices only; modern items inherit the
 *  global markup / use explicit entries / stay flat, same as the item price. */
export function resolveModifierPriceAdjust(opt, menuItem, zone, globalZoneCfg) {
  const mode = menuItem?.zonePricingMode == null ? 'explicit' : menuItem.zonePricingMode;
  return resolveZonePrice(
    { price: Number(opt?.priceAdjust) || 0, zonePrices: opt?.zonePrices },
    { zone, mode, globalZoneCfg }
  );
}
