// customer-pwa/src/utils/effectivePrice.js
// Pure zone-price resolver for the PWA's getEffectivePrice / getBasePrice.
// Exported for unit-testing; consumed by CustomerSessionLayout.
// PARITY: uses the same resolveZonePrice helper as client + server.
import { resolveZonePrice } from './zonePrice.js';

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
      // Size variants: use selected or first
      row = selectedVariant || pv[0];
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
    const row = (pv.length > 0 && !isLegacyKeys) ? (selectedVariant || pv[0]) : item;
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
