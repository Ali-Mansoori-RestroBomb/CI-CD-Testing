// Pure client mirror of server/src/services/offer.service.js#resolveAutoCombos — keep in sync.
//
// Auto-detect and stack all beneficial combos over a cart. Each item unit is
// allocated to at most one combo set (greedy: highest per-set saving first),
// so overlapping combos (e.g. "4 Pizza" vs "Onion+Corn") never double-count an
// item. Non-beneficial combos (saving <= 0) are skipped. Uses current line
// prices, so price_override is honoured. No side effects, no imports.
//
// @param {Array<{_id, label, comboPrice, comboItems:Array<{itemId, qty}>}>} comboOffers
// @param {Array<{menuItemId, price, quantity}>} items
// @returns {{ appliedCombos: Array<{offerId, label, comboPrice, sets, discountAmount}>, totalDiscount: number }}
export function resolveAutoCombos(comboOffers, items) {
  const availQty = new Map();   // itemIdStr -> remaining quantity
  const unitPrice = new Map();  // itemIdStr -> unit line price
  for (const it of items || []) {
    const key = it?.menuItemId != null ? String(it.menuItemId) : null;
    if (!key) continue;
    availQty.set(key, (availQty.get(key) || 0) + (Number(it.quantity) || 0));
    if (!unitPrice.has(key)) unitPrice.set(key, Number(it.price) || 0);
  }

  const candidates = [];
  for (const offer of comboOffers || []) {
    if (!Array.isArray(offer?.comboItems) || offer.comboItems.length === 0) continue;
    const req = new Map(); // itemIdStr -> requiredQty per set
    let ok = true;
    for (const ci of offer.comboItems) {
      const idStr = ci?.itemId != null ? String(ci.itemId) : null;
      if (!idStr) { ok = false; break; }
      req.set(idStr, (req.get(idStr) || 0) + (ci.qty || 1));
    }
    if (!ok) continue;
    let setPrice = 0;
    for (const [idStr, q] of req) setPrice += (unitPrice.get(idStr) || 0) * q;
    const perSetSaving = setPrice - (Number(offer.comboPrice) || 0);
    if (perSetSaving <= 0) continue;
    candidates.push({
      offerId: String(offer._id),
      label: offer.label || 'Combo',
      comboPrice: Number(offer.comboPrice) || 0,
      req,
      perSetSaving,
    });
  }

  const canForm = (req) => {
    for (const [idStr, q] of req) if ((availQty.get(idStr) || 0) < q) return false;
    return true;
  };
  // Deterministic: saving desc, then offerId asc.
  const rank = () => candidates
    .filter((c) => canForm(c.req))
    .sort((a, b) => (b.perSetSaving - a.perSetSaving) || (a.offerId < b.offerId ? -1 : 1));

  const claimed = new Map();
  let next = rank();
  while (next.length > 0) {
    const c = next[0];
    for (const [idStr, q] of c.req) availQty.set(idStr, availQty.get(idStr) - q);
    const cur = claimed.get(c.offerId)
      || { offerId: c.offerId, label: c.label, comboPrice: c.comboPrice, sets: 0, discountAmount: 0 };
    cur.sets += 1;
    cur.discountAmount += c.perSetSaving;
    claimed.set(c.offerId, cur);
    next = rank();
  }

  const appliedCombos = [...claimed.values()].map((c) => ({
    offerId: c.offerId,
    label: c.label,
    comboPrice: c.comboPrice,
    sets: c.sets,
    discountAmount: Math.round(c.discountAmount * 100) / 100,
  }));
  const totalDiscount = Math.round(
    appliedCombos.reduce((s, c) => s + c.discountAmount, 0) * 100) / 100;
  return { appliedCombos, totalDiscount };
}
