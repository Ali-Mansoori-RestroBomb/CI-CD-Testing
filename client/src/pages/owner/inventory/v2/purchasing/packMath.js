/**
 * The server stores every PO quantity and price in STOCK units (plan D5).
 * Vendors think in packs. These four functions are the only place the two
 * meet. Keep all conversion here, so a screen never divides by the wrong thing.
 */
const r3 = (n) => Math.round(n * 1000) / 1000;
const r2 = (n) => Math.round(n * 100) / 100;
const r6 = (n) => Math.round(n * 1e6) / 1e6;
const size = (s) => (Number(s) > 0 ? Number(s) : null);

export const toStockQty = (packs, packSize) => r3((Number(packs) || 0) * (size(packSize) || 1));
export function toPacks(qty, packSize) {
  const s = size(packSize);
  if (!s) return null;
  const p = r3((Number(qty) || 0) / s);
  return Number.isInteger(p) ? p : null;
}
/** Stored cost: kept to 6 decimals, since ₹45 a 1000 g pack is ₹0.045/g and 2 dp would make it ₹0.05. */
export const perUnitCost = (pricePerPack, packSize) => r6((Number(pricePerPack) || 0) / (size(packSize) || 1));
/** Display only: what a pack costs, to the paisa. Never send this back as a price. */
export const perPackCost = (unitCost, packSize) => r2((Number(unitCost) || 0) * (size(packSize) || 1));
