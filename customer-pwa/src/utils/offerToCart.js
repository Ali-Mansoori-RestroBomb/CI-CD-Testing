/**
 * Turns an offers-strip card into the cart additions it stands for.
 *
 * Every line resolves to the FULL menu row rather than the trimmed
 * `{ menuItemId, name, qty }` the server sends, because addToCart prices a line
 * from `priceVariants` / `modifierGroups` / zone config — a stub would land in
 * the cart at the wrong price.
 *
 * All-or-nothing on purpose: if one dish of a combo can't be resolved (filtered
 * out by a service slot, deleted since the payload was built) we add none of it.
 * A partial combo does not unlock the combo price, so the customer would pay
 * full price for a random subset and never see the deal they tapped.
 *
 * @param {{kind: string, available?: boolean, items?: Array<{menuItemId: string, qty?: number}>}} offer
 * @param {Array<object>} menuItems - the restaurant's full menu rows
 * @returns {Array<{item: object, qty: number}>}
 */
export function offerCartLines(offer, menuItems) {
  if (!offer || offer.kind === 'code' || offer.available === false) return [];
  const lines = Array.isArray(offer.items) ? offer.items : [];
  if (lines.length === 0) return [];

  const byId = new Map((menuItems || []).map((i) => [String(i._id), i]));
  const out = [];
  for (const line of lines) {
    const item = byId.get(String(line.menuItemId));
    if (!item) return [];
    out.push({ item, qty: Math.max(1, Number(line.qty) || 1) });
  }
  return out;
}
