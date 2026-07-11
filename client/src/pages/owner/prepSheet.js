// Pure helpers for the Prep Sheet — kept out of the component so they're unit-testable.
// All read the brain prep-today shape: predictions[slot] = [{ id, name, predicted_qty,
// avg_qty, confidence }].

export const SLOT_ORDER = ['Breakfast', 'Lunch', 'Evening', 'Dinner', 'Late Night'];

// Confidence in plain words — a line cook never sees "high/medium/low".
export const CONFIDENCE = {
  high: { label: 'Very sure', hint: 'made often on this day' },
  medium: { label: 'Likely', hint: 'made a few times' },
  low: { label: 'Rough guess', hint: 'not much history yet' },
};

const qtyOf = (it) => Number(it?.predicted_qty) || 0;

export function activeSlots(predictions) {
  return SLOT_ORDER.filter((s) => Array.isArray(predictions?.[s]) && predictions[s].length > 0);
}

export function slotTotal(items) {
  return (items || []).reduce((n, it) => n + qtyOf(it), 0);
}

export function sheetTotal(predictions) {
  return activeSlots(predictions).reduce((n, s) => n + slotTotal(predictions[s]), 0);
}

// Slot with the largest total quantity — "busiest time" in plain words.
export function busiestSlot(predictions) {
  const slots = activeSlots(predictions);
  if (!slots.length) return null;
  return slots.reduce((best, s) => (slotTotal(predictions[s]) > slotTotal(predictions[best]) ? s : best), slots[0]);
}

// The single highest-quantity dish across the whole day.
export function topDish(predictions) {
  let top = null;
  for (const s of activeSlots(predictions)) {
    for (const it of predictions[s]) {
      if (!top || qtyOf(it) > top.qty) top = { name: it.name, qty: qtyOf(it), slot: s };
    }
  }
  return top;
}

// Largest single quantity in the sheet — the 100% reference for demand bars.
export function maxQty(predictions) {
  let m = 0;
  for (const s of activeSlots(predictions)) {
    for (const it of predictions[s]) m = Math.max(m, qtyOf(it));
  }
  return m || 1;
}
