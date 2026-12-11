// customer-pwa/src/utils/effectivePrice.js
// Pure zone-price resolver for the PWA's getEffectivePrice / getBasePrice.
// Exported for unit-testing; consumed by CustomerSessionLayout.
// PARITY: uses the same resolveZonePrice helper as client + server.
import { resolveZonePrice } from './zonePrice.js';

/**
 * The real size row for a selected size. The app stores a chosen size as
 * {key,label,price} — without that size's zonePrices — so resolving against the
 * stored object fell back to the non-AC price on an AC table (9 Teas, 2026-10-22:
 * cart ₹99, bill ₹110). Look the size up on the item by key; keep the passed
 * object only when no size matches.
 */
function sizeRow(pv, selectedVariant) {
  if (!selectedVariant) return pv[0];
  return pv.find((v) => v?.key === selectedVariant.key) || selectedVariant;
}

/**
 * Compute the zone-resolved effective price for a menu item.
 *
 * Supports two item models:
 *   • New model (item.zonePricingMode defined): resolves via resolveZonePrice.
 *   • Legacy model (ac/non_ac priceVariant keys, no zonePricingMode): legacy key lookup.
 *
 * offerPrice overlay applied on top — wins only when strictly lower.
 *
 * @param {Object}      item                - MenuItem
 * @param {string|null} tableZone           - 'ac' for AC table, null for delivery/non-AC/no-zone
 * @param {Object|undefined} globalZoneCfg  - Restaurant.settings.zonePricing
 * @param {Object|null} selectedVariant     - selected size variant (new-model size items)
 * @param {string|null} legacyTablePriceZone- 'ac'|'non_ac'|null (legacy items only)
 * @returns {number}
 */
export function computeEffectivePrice(item, tableZone, globalZoneCfg, selectedVariant, legacyTablePriceZone) {
  if (!item) return 0;
  const pv = Array.isArray(item.priceVariants) ? item.priceVariants : [];
  let zonePrice;

  if (item.zonePricingMode !== undefined) {
    // ── New model: resolveZonePrice ──────────────────────────────────────
    // Zone is binary: 'ac' for AC dine-in, null for delivery / no-zone / non-AC.
    const isLegacyKeys = pv.some((v) => v?.key === 'ac' || v?.key === 'non_ac');
    let row;
    if (pv.length > 0 && !isLegacyKeys) {
      // Size variants: the selected size's real row, or the first size
      row = sizeRow(pv, selectedVariant);
    } else {
      // No-size item (or legacy keys — safe fallback to item level)
      row = item;
    }
    zonePrice = resolveZonePrice(row, { zone: tableZone, mode: item.zonePricingMode, globalZoneCfg });
  } else {
    // ── Legacy path: ac / non_ac priceVariant key lookup ─────────────────
    if (!pv.length) {
      zonePrice = Number(item.price) || 0;
    } else if (legacyTablePriceZone === 'ac') {
      const v = pv.find((x) => x?.key === 'ac');
      zonePrice = v?.price != null ? Number(v.price) : Number(item.price) || 0;
    } else if (legacyTablePriceZone === 'non_ac') {
      const v = pv.find((x) => x?.key === 'non_ac' || x?.key === 'default');
      zonePrice = v?.price != null ? Number(v.price) : Number(item.price) || 0;
    } else {
      // No zone: use selected variant or first variant or item base
      if (selectedVariant?.price != null) {
        zonePrice = Number(selectedVariant.price);
      } else {
        const first = pv[0];
        zonePrice = first?.price != null ? Number(first.price) : Number(item.price) || 0;
      }
    }
  }

  const op = item.offerPrice != null ? Number(item.offerPrice) : null;
  if (op != null && op < zonePrice) return op;
  return zonePrice;
}

/**
 * Zone-resolved price WITHOUT the offerPrice overlay — for strikethrough display.
 * Same parameters as computeEffectivePrice.
 * @returns {number}
 */
export function computeBasePrice(item, tableZone, globalZoneCfg, selectedVariant, legacyTablePriceZone) {
  if (!item) return 0;
  const pv = Array.isArray(item.priceVariants) ? item.priceVariants : [];

  if (item.zonePricingMode !== undefined) {
    const isLegacyKeys = pv.some((v) => v?.key === 'ac' || v?.key === 'non_ac');
    const row = (pv.length > 0 && !isLegacyKeys) ? sizeRow(pv, selectedVariant) : item;
    return resolveZonePrice(row, { zone: tableZone, mode: item.zonePricingMode, globalZoneCfg });
  }

  if (!pv.length) return Number(item.price) || 0;
  if (legacyTablePriceZone === 'ac') {
    const v = pv.find((x) => x?.key === 'ac');
    return v?.price != null ? Number(v.price) : Number(item.price) || 0;
  }
  if (legacyTablePriceZone === 'non_ac') {
    const v = pv.find((x) => x?.key === 'non_ac' || x?.key === 'default');
    return v?.price != null ? Number(v.price) : Number(item.price) || 0;
  }
  if (selectedVariant?.price != null) return Number(selectedVariant.price);
  const first = pv[0];
  return first?.price != null ? Number(first.price) : Number(item.price) || 0;
}

/**
 * Whether the customer gets a size picker for this item.
 *
 * Legacy zone items carry their AC / non-AC prices AS variants (variantType 'zone',
 * or keys 'ac' / 'non_ac'); at a zoned table the TABLE chooses between those, so
 * there is nothing to pick. Real sizes (pizza 6"/8"/10") are the customer's choice
 * at every table. This used to be "no picker whenever the table has a zone", which
 * at 9 Teas — every table AC or non-AC — meant a pizza could only be ordered at its
 * first size (2026-10-22).
 *
 * @param {Object} item
 * @param {'ac'|'non_ac'|null} tablePriceZone
 * @param {{ deliveryOnly?: boolean }} [opts]
 */
export function canChooseSize(item, tablePriceZone, { deliveryOnly = false } = {}) {
  const pv = Array.isArray(item?.priceVariants) ? item.priceVariants : [];
  const legacyZone = item?.variantType === 'zone' || pv.some((v) => v?.key === 'ac' || v?.key === 'non_ac');
  if (tablePriceZone) return !legacyZone;
  if (deliveryOnly && item?.variantType === 'zone') return false;
  return true;
}
