/**
 * resolveLineQuantity(line, orderVariant) → the line's quantity (in its entry unit) for that variant.
 *
 * Lookup order:
 *   1. variantKey exact match against variantQuantities[].variantKey
 *   2. variantLabel case-insensitive match against variantQuantities[].variantLabel
 *   3. Base line.quantity (back-compat: no variantQuantities, empty array, or no match)
 *
 * @param {{ quantity: number, variantQuantities?: Array<{variantKey?:string, variantLabel?:string, quantity:number}> }} line
 * @param {{ variantKey?: string, variantLabel?: string }} orderVariant
 * @returns {number}
 */
export function resolveLineQuantity(line, orderVariant = {}) {
  const vq = line?.variantQuantities;
  if (Array.isArray(vq) && vq.length) {
    const key = orderVariant?.variantKey || undefined;
    const label = String(orderVariant?.variantLabel || '').trim().toLowerCase();
    let hit = key ? vq.find((v) => v.variantKey === key) : null;
    if (!hit && label) hit = vq.find((v) => String(v.variantLabel || '').trim().toLowerCase() === label);
    if (hit && hit.quantity != null) return Number(hit.quantity) || 0;
  }
  return Number(line?.quantity) || 0;
}
