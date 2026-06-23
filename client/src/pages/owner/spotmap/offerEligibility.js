/**
 * offerEligibility.js
 *
 * Pure client-side mirror of server/src/services/offer.service.js#resolveAppliedOffer.
 * No React, no axios, no side effects. All offer-rule logic is copied from the server
 * so the preview shown in Fast-POS matches exactly what the server will charge.
 *
 * @param {Array} offers  - Array of offer objects from the API
 * @param {Array} items   - Cart items: [{ menuItemId, price, quantity }]
 * @param {number} subtotal - Cart subtotal (sum of price*quantity for all items)
 * @param {number} [now]  - Timestamp in ms (defaults to Date.now())
 * @returns {Array} One row per offer: { offerId, label, code, type, active, eligible, discountPreview, reason }
 *   `active`  - offer is in its time window + under maxUses (independent of the cart).
 *   `eligible`- active AND the cart satisfies it (minOrder / combo items present).
 *   A combo is `active` but not yet `eligible` until its items are in the cart — the
 *   UI uses `active` to keep a combo card tappable (tapping adds its items).
 */
export function evaluateOffers(offers, items, subtotal, now = Date.now()) {
  return offers.map((offer) => {
    const base = {
      offerId: offer._id,
      label: offer.label,
      code: offer.code || undefined,
      type: offer.type,
    };

    // --- 1. Active window check (mirrors: isActive + startAt/$lte/now + endAt/$gte/now) ---
    // toMs: handles both epoch-ms numbers and ISO date strings (Number("ISO") === NaN)
    const toMs = (v) => {
      if (v == null) return null;
      const n = (typeof v === 'number') ? v : new Date(v).getTime();
      return Number.isNaN(n) ? null : n;
    };
    const startAt = toMs(offer.startAt);
    const endAt = toMs(offer.endAt);
    if (!offer.isActive || (startAt != null && startAt > now) || (endAt != null && endAt < now)) {
      return { ...base, active: false, eligible: false, discountPreview: 0, reason: 'Not active now' };
    }

    // --- 2. Usage limit check (mirrors: maxUses != null && usageCount >= maxUses) ---
    if (offer.maxUses != null && (offer.usageCount || 0) >= offer.maxUses) {
      return { ...base, active: false, eligible: false, discountPreview: 0, reason: 'Usage limit reached' };
    }

    // --- 3. Applicable subtotal (mirrors: itemIds scoping) ---
    let applicableSubtotal = subtotal;
    if (Array.isArray(offer.itemIds) && offer.itemIds.length > 0) {
      const idSet = new Set(offer.itemIds.map((id) => String(id)));
      applicableSubtotal = items
        .filter((i) => i.menuItemId && idSet.has(String(i.menuItemId)))
        .reduce((s, i) => s + i.price * i.quantity, 0);
    }

    // --- 4. Min order check (mirrors: applicableSubtotal < minOrder) ---
    const minOrder = Number(offer.minOrderAmount) || 0;
    if (applicableSubtotal < minOrder) {
      const shortfall = minOrder - applicableSubtotal;
      return { ...base, active: true, eligible: false, discountPreview: 0, reason: `Add ₹${shortfall} more` };
    }

    // --- 5. Discount computation (mirrors resolveAppliedOffer switch by type) ---
    let discountAmount = 0;

    if (offer.type === 'combo') {
      // Combo: require all comboItems present at the required qty
      const comboItems = Array.isArray(offer.comboItems) ? offer.comboItems : [];
      let missing = false;
      for (const ci of comboItems) {
        const ciIdStr = String(ci.itemId);
        const requiredQty = ci.qty || 1;
        const match = items.find((oi) => String(oi.menuItemId) === ciIdStr);
        if (!match || match.quantity < requiredQty) {
          missing = true;
          break;
        }
      }
      if (missing) {
        return { ...base, active: true, eligible: false, discountPreview: 0, reason: 'Combo items missing' };
      }
      // comboItemTotal = sum of match.price * ci.qty for each combo item
      const comboItemTotal = comboItems.reduce((s, ci) => {
        const match = items.find((oi) => String(oi.menuItemId) === String(ci.itemId));
        return s + (match ? match.price * (ci.qty || 1) : 0);
      }, 0);
      discountAmount = Math.max(0, comboItemTotal - (offer.comboPrice || 0));
    } else if (offer.type === 'percentage') {
      // Math.round(applicableSubtotal * clamp(value, 0, 100) / 100)
      discountAmount = Math.round(
        (applicableSubtotal * Math.min(100, Math.max(0, offer.value))) / 100,
      );
    } else {
      // fixed: min(value, applicableSubtotal)
      discountAmount = Math.min(offer.value, applicableSubtotal);
    }

    // --- 6. Cap to overall subtotal (mirrors: Math.min(discountAmount, subtotal)) ---
    discountAmount = Math.min(discountAmount, subtotal);

    return { ...base, active: true, eligible: true, discountPreview: discountAmount, reason: '' };
  });
}
