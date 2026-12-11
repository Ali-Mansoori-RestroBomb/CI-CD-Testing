import { toBaseQuantity, normalizeUnit } from './unitConvert.js';
import { resolveLineQuantity } from './resolveLineQuantity.js';

/**
 * Matches variant labels that are purely a piece count:
 *   "4pc", "6 pcs", "12 pieces", "4" — all match and capture the digit.
 * Labels like "500ml", "Large", "Half" do NOT match.
 */
const PIECE_LABEL = /^\s*(\d+)\s*(pc|pcs|piece|pieces)?\s*$/i;

/**
 * Per-sale quantity (in the ingredient's base unit) to deduct for a stockLink item.
 *
 * Priority:
 *   1. Explicit variantQuantities override (owner-set) — resolved via resolveLineQuantity,
 *      then converted from stockLink.unit → ingredientUnit.
 *   2. Size-safe piece auto-parse — only when normalizeUnit(ingredientUnit) === 'piece'
 *      AND the variant label matches a pure piece-count pattern (Npc / N pieces / N).
 *      Labels like "500ml", "Large", "Half" do NOT trigger this path.
 *   3. Fallback — toBaseQuantity(quantityPerSale ?? 1, stockLink.unit, ingredientUnit).
 *
 * @param {{ quantityPerSale?: number, unit?: string, variantQuantities?: Array }} stockLink
 * @param {string} ingredientUnit  - the ingredient's base unit (e.g. 'piece', 'kg', 'litre')
 * @param {{ variantKey?: string, variantLabel?: string }} [orderVariant]
 * @returns {number}  quantity in the ingredient's base unit (per 1 unit sold)
 */
export function resolveStockLinkPieces(stockLink, ingredientUnit, orderVariant = {}) {
  if (!stockLink) return 0;

  // 1. Manual per-variant override (if the owner configured variantQuantities).
  if (Array.isArray(stockLink.variantQuantities) && stockLink.variantQuantities.length) {
    const base = {
      ingredientId: null,
      quantity: stockLink.quantityPerSale ?? 1,
      unit: stockLink.unit,
      variantQuantities: stockLink.variantQuantities,
    };
    const resolved = resolveLineQuantity(base, orderVariant);
    // Enter the override path when a variant matched (quantity changed) OR when any variant
    // identifier was supplied (so we honour the explicit config even on a miss).
    if (resolved !== (stockLink.quantityPerSale ?? 1) || orderVariant?.variantKey || orderVariant?.variantLabel) {
      return toBaseQuantity(resolved, stockLink.unit, ingredientUnit);
    }
  }

  // 2. Size-safe piece auto-parse: piece-unit ingredient + piece-style label only.
  if (normalizeUnit(ingredientUnit) === 'piece') {
    const m = PIECE_LABEL.exec(orderVariant?.variantLabel || '');
    if (m) return Number(m[1]);
  }

  // 3. Fallback: configured per-sale quantity, converted to base unit.
  return toBaseQuantity(stockLink.quantityPerSale ?? 1, stockLink.unit, ingredientUnit);
}
