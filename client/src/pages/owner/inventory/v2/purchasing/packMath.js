/**
 * The server stores every PO quantity and price in STOCK units (plan D5).
 * Vendors think in packs. These four functions are the only place the two
 * meet. Keep all conversion here, so a screen never divides by the wrong thing.
 */
const r3 = (n) => Math.round(n * 1000) / 1000;
const r2 = (n) => Math.round(n * 100) / 100;
const size = (s) => (Number(s) > 0 ? Number(s) : null);

export const toStockQty = (packs, packSize) => r3((Number(packs) || 0) * (size(packSize) || 1));
export function toPacks(qty, packSize) {
  const s = size(packSize);
  if (!s) return null;
  const p = r3((Number(qty) || 0) / s);
  return Number.isInteger(p) ? p : null;
}
export const perUnitCost = (pricePerPack, packSize) => r2((Number(pricePerPack) || 0) / (size(packSize) || 1));
export const perPackCost = (unitCost, packSize) => r2((Number(unitCost) || 0) * (size(packSize) || 1));
