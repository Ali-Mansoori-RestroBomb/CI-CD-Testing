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

/**
 * Client mirror of server/src/services/offerTiming.js#isOfferLiveNow.
 * Checks dailyWindow (IST minutes-of-day) + days (IST weekday 0=Sun..6=Sat).
 * The date-range check is handled by the caller's step 1.
 *
 * @param {object} offer - offer object (may include dailyWindow + days)
 * @param {number} nowMs - current timestamp in ms (Date.now())
 * @returns {boolean}
 */
function isOfferLiveNow(offer, nowMs) {
  const date = new Date(nowMs);

  // Daily window gate
  if (offer.dailyWindow != null) {
    const { start, end } = offer.dailyWindow;
    if (Number.isFinite(start) && Number.isFinite(end)) {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
      }).formatToParts(date);
      const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
      const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
      const mins = h * 60 + m;
      const inWin =
        start <= end
          ? mins >= start && mins < end
          : mins >= start || mins < end;
      if (!inWin) return false;
    }
  }

  // Days gate
  if (Array.isArray(offer.days) && offer.days.length > 0) {
    const dayStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
    }).format(date);
    const dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const dow = dowMap[dayStr] ?? 0;
    if (!offer.days.includes(dow)) return false;
  }

  return true;
}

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

    // --- 1b. Daily-window + days filter (mirrors: offerTiming.js#isOfferLiveNow) ---
    if (!isOfferLiveNow(offer, now)) {
      return { ...base, active: false, eligible: false, discountPreview: 0, reason: 'Not active now' };
    }

    // --- 2. Usage limit check (mirrors: maxUses != null && usageCount >= maxUses) ---
    if (offer.maxUses != null && (offer.usageCount || 0) >= offer.maxUses) {
      return { ...base, active: false, eligible: false, discountPreview: 0, reason: 'Usage limit reached' };
    }

    // --- 2b. price_override offers are applied AUTOMATICALLY per item: the item's price is
    // already overridden when it's added to the cart (see getActivePriceOverrides → offerPrice),
    // so there is no session-level discount to apply at settle (the server returns 0 for them).
    // They must NOT appear as a selectable "applied" settle offer — otherwise a cashier can
    // "apply" one that does nothing (and one whose item isn't even in the cart). ---
    if (offer.type === 'price_override') {
      return { ...base, active: true, eligible: false, discountPreview: 0, reason: 'Auto-applied per item' };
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
      // Combo: require all comboItems present at the required qty.
      // Aggregate cart quantities per menu item — the same item can be split
      // across multiple cart lines (e.g. added twice at Fast POS).
      const comboItems = Array.isArray(offer.comboItems) ? offer.comboItems : [];
      const cartQty = new Map();
      const cartPrice = new Map();
      for (const oi of items) {
        const key = oi.menuItemId != null ? String(oi.menuItemId) : null;
        if (!key) continue;
        cartQty.set(key, (cartQty.get(key) || 0) + (Number(oi.quantity) || 0));
        if (!cartPrice.has(key)) cartPrice.set(key, Number(oi.price) || 0);
      }
      const missingNames = [];
      let comboSets = Infinity;
      for (const ci of comboItems) {
        const ciIdStr = String(ci.itemId);
        const requiredQty = ci.qty || 1;
        const haveQty = cartQty.get(ciIdStr) || 0;
        if (haveQty < requiredQty) {
          missingNames.push(ci.name || 'item');
        } else {
          comboSets = Math.min(comboSets, Math.floor(haveQty / requiredQty));
        }
      }
      if (missingNames.length) {
        // Name the missing items so the cashier knows what to add to unlock the combo.
        return { ...base, active: true, eligible: false, discountPreview: 0, reason: `Add ${missingNames.join(' + ')}` };
      }
      // comboItemTotal = sum of price * ci.qty for each combo item, then the
      // discount applies once per COMPLETE combo set in the cart (mirrors server).
      const comboItemTotal = comboItems.reduce((s, ci) => {
        const price = cartPrice.get(String(ci.itemId)) || 0;
        return s + price * (ci.qty || 1);
      }, 0);
      if (!Number.isFinite(comboSets) || comboSets < 1) comboSets = 1;
      discountAmount = Math.max(0, comboItemTotal - (offer.comboPrice || 0)) * comboSets;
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
