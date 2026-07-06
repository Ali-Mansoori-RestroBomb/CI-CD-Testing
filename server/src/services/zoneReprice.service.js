// server/src/services/zoneReprice.service.js
import { resolveZonePrice } from '../utils/zonePrice.js';
import { isItemVoided } from './sessionBill.service.js';

/**
 * Re-price an order's lines for a target dine-in zone. Mutates line prices in place.
 * Mirrors the pricing paths in order.controller.js createManualOrder so transfer
 * pricing == creation pricing.
 *
 * @param {object} order  order doc/clone with `.items`
 * @param {'ac'|null} targetZone  destination zone (from targetTable.isAc)
 * @param {Map<string,object>} menuMap  menuItemId string -> MenuItem lean doc
 * @param {object} restaurant  needs settings.zonePricing for modern markup
 * @returns {{ changed: boolean, changedLines: Array<{name:string,from:number,to:number}> }}
 */
export function repriceOrderLinesForZone(order, targetZone, menuMap, restaurant) {
  const globalZoneCfg = restaurant?.settings?.zonePricing;
  const changedLines = [];

  for (const line of order.items || []) {
    if (isItemVoided(line)) continue;
    const menuItem = menuMap.get(line.menuItemId?.toString());
    if (!menuItem) continue; // unresolvable — leave unchanged

    const modifierTotal = (line.selectedModifiers || []).reduce((s, m) => s + (Number(m.priceAdjust) || 0), 0);
    const oldPrice = Number(line.price) || 0;

    const isLegacyZoneItem = menuItem.zonePricingMode == null
      && (menuItem.priceVariants || []).some((v) => v.key === 'ac' || v.key === 'non_ac');

    let newBase = null;
    if (isLegacyZoneItem) {
      // Only re-price a line currently sitting on a zone variant (skip size-only / combined).
      if (line.variantKey === 'ac' || line.variantKey === 'non_ac') {
        const targetKey = targetZone === 'ac' ? 'ac' : 'non_ac';
        const targetVariant = (menuItem.priceVariants || []).find((v) => v.key === targetKey);
        if (targetVariant) {
          newBase = Number(targetVariant.price) || 0;
          line.variantKey = targetVariant.key;
          if (targetVariant.label != null) line.variantLabel = String(targetVariant.label);
        }
      }
    } else if (menuItem.zonePricingMode != null) {
      const variantRow = line.variantKey
        ? (menuItem.priceVariants || []).find((v) => v.key === String(line.variantKey))
        : null;
      newBase = resolveZonePrice(variantRow || menuItem, {
        zone: targetZone,
        mode: menuItem.zonePricingMode,
        globalZoneCfg,
      });
    }
    // Flat item (newBase stays null) → unchanged.
    if (newBase == null) continue;

    const newPrice = Number(newBase) + modifierTotal;
    if (newPrice !== oldPrice) {
      line.price = newPrice;
      changedLines.push({ name: line.name || 'Item', from: oldPrice, to: newPrice });
    }
  }

  return { changed: changedLines.length > 0, changedLines };
}
