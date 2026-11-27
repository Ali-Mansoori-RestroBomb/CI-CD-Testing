/**
 * One printed line per dish, not one per punch.
 *
 * A dine-in bill covers the whole session, so every round a captain punches
 * adds its own line. Jalaram bill 28 (1 Sep 2026) printed "Fulka Roti Ghee"
 * fourteen separate times and "Masala Chhas" twice — 21 lines for 7 dishes.
 * The money was right and the paper was unreadable, and a customer cannot check
 * a bill they cannot read.
 *
 * MIRROR OF `mergeBillLines` in `server/src/services/sessionBill.service.js`.
 * The two must stay identical: this one prints the bill from a tablet during an
 * outage, that one prints it from the server, and a customer handed both must
 * not see two different documents. Change one, change the other.
 */

/**
 * What makes two punched lines the SAME line.
 *
 * Strict on purpose. Merging is a convenience for the reader, so anything that
 * could make two lines genuinely different sales — a different price, a
 * variant, a modifier, a line adjustment — keeps them apart. Hiding a real
 * difference behind a bigger number is far worse than a long bill.
 *
 * A kitchen note is NOT a difference on the bill: it is for the cook, it is on
 * the KOT, and the bill no longer prints it, so "Paneer Handi" and "Paneer Handi
 * (grated paneer)" are the same sale at the same price and print as one line.
 */
function billLineKey(item) {
  return JSON.stringify([
    item.menuItemId ? String(item.menuItemId) : (item.name || ''),
    item.name || '',
    item.variantLabel || '',
    Number(item.price) || 0,
    (item.selectedModifiers || []).map((m) => [m?.label ?? '', m?.priceAdjust ?? '']),
    item.taxExempt === true,
    item.billAdjustment ?? null,
  ]);
}

const isVoided = (item) => item?.billAdjustment?.voided === true;

/**
 * Collapse identical lines into one, summing the quantity.
 *
 * Never mutates the input — the same items are used to compute the money — and
 * the sum of qty x price is unchanged by construction, since only lines that
 * already share a price are ever combined. Voided lines pass through untouched:
 * they carry their own meaning and must not absorb a live sale.
 *
 * @param {object[]} items
 * @returns {object[]} new line objects, in first-seen order
 */
export function mergeBillLines(items) {
  const merged = [];
  const byKey = new Map();
  for (const item of items || []) {
    if (!item) continue;
    if (isVoided(item)) { merged.push(item); continue; }
    const key = billLineKey(item);
    const seen = byKey.get(key);
    if (seen) {
      seen.quantity = (Number(seen.quantity) || 0) + (Number(item.quantity) || 0);
      continue;
    }
    const copy = { ...item, quantity: Number(item.quantity) || 0 };
    byKey.set(key, copy);
    merged.push(copy);
  }
  return merged;
}
