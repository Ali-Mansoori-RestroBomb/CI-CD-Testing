/**
 * Which printers an order's SERVICE AREA claims.
 *
 * Station routing (kotRouting.js) answers "what is in this order". This answers
 * "where did it come from" — the hall or counter that took it. The two compose:
 * a dish still prints at the station that cooks it, wherever it was ordered, and
 * only the leftovers plus the bill follow the area.
 *
 * Every gap degrades to the global keys rather than dropping a slip: the flag
 * off, no area on the order, an area matching nothing configured, or an area
 * configured with no printer. A kitchen that is mid-setup must still print.
 */

// kotRouting.js is the module that actually addresses the main kitchen ticket;
// this one only composes on top of it (see the module doc above), so it borrows
// the constant rather than keeping a second 'kot' literal in sync by hand.
import { DEFAULT_KOT_PRINTER } from './kotRouting.js';

export const DEFAULT_BILL_PRINTER = 'bill';

/** Blank and whitespace-only keys are not routing targets — they would address nothing. */
function usableKey(key) {
  const k = typeof key === 'string' ? key.trim() : '';
  return k || null;
}

/**
 * @param {object} order       needs `serviceArea`
 * @param {object} restaurant  needs `flags.areaPrinterRouting` and `settings.serviceAreas`
 * @returns {{ billKey: string, kotFallbackKey: string, areaName: string|null }}
 */
export function areaPrintersFor(order, restaurant) {
  const fallback = {
    billKey: DEFAULT_BILL_PRINTER,
    kotFallbackKey: DEFAULT_KOT_PRINTER,
    kotCopyKeys: [],
    areaName: null,
  };

  if (restaurant?.flags?.areaPrinterRouting !== true) return fallback;

  const name = order?.serviceArea;
  if (!name) return fallback;

  const areas = restaurant?.settings?.serviceAreas;
  if (!Array.isArray(areas)) return fallback;

  // Exact match: floorOrWing is free text and the settings UI seeds the area list
  // from it, so the two agree by construction. Case-folding here would silently
  // merge two areas an owner deliberately named differently.
  const area = areas.find((a) => a?.name === name);
  if (!area) return fallback;

  return {
    billKey: usableKey(area.billPrinterKey) || DEFAULT_BILL_PRINTER,
    kotFallbackKey: usableKey(area.kotFallbackKey) || DEFAULT_KOT_PRINTER,
    // Printers that take a FULL copy of every order from this area — the hall's
    // own counter and the main kitchen. Separate from the fallback, which is only
    // the leftovers; a copy is the whole ticket.
    kotCopyKeys: [...new Set(
      (Array.isArray(area.kotCopyKeys) ? area.kotCopyKeys : []).map(usableKey).filter(Boolean),
    )],
    areaName: area.name,
  };
}
