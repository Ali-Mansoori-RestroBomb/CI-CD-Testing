/**
 * Size-scoped modifier options and size-specific stock draw (#11, Crunchiz).
 *
 * One product, several sizes, and each size has its OWN packets: a Large cup is
 * filled from a Large-Mango packet, not a Small-Mango one. Two things follow:
 *
 *   1. the POS must offer only the flavours that exist in the chosen size, and
 *   2. the punch must deduct the packet for THAT size.
 *
 * Both rules live here so the screen and the stock ledger cannot disagree — a
 * mismatch is invisible (the right flavour is served, the wrong packet is
 * decremented) and only surfaces weeks later as a stock-take discrepancy.
 *
 * Backward compatibility is the default in both directions: an option with no
 * `variantKeys` is valid in every size, and an option with no `variantLinks`
 * draws its usual `ingredientLink`. Nothing already configured changes.
 */

/**
 * Is this option offered in the given size?
 *
 * An option with no `variantKeys` is size-agnostic (Extra Cheese fits any size).
 * A line with no variantKey cannot be filtered, so nothing is hidden — never
 * withhold a flavour from the counter because of missing data.
 */
export function optionAllowedForVariant(option, variantKey) {
  const keys = option?.variantKeys;
  if (!Array.isArray(keys) || keys.length === 0) return true;
  if (!variantKey) return true;
  return keys.map(String).includes(String(variantKey));
}

/** The options of one modifier group that apply to the given size. */
export function optionsForVariant(group, variantKey) {
  const options = Array.isArray(group?.options) ? group.options : [];
  return options.filter((o) => optionAllowedForVariant(o, variantKey));
}

/**
 * Every group of an item, with its options narrowed to the given size.
 *
 * A group left with no options is dropped — an empty "Choose a flavour" box is
 * worse than no box, and a REQUIRED empty group would block the punch outright.
 */
export function modifierGroupsForVariant(menuItem, variantKey) {
  const groups = Array.isArray(menuItem?.modifierGroups) ? menuItem.modifierGroups : [];
  return groups
    .map((g) => ({ ...g, options: optionsForVariant(g, variantKey) }))
    .filter((g) => g.options.length > 0);
}

/**
 * Which ingredient this option draws from, for the given size.
 *
 * Once an option declares per-size links, an UNMAPPED size deducts nothing
 * rather than falling back to the generic link. Deducting nothing shows up as a
 * shortfall at the next stock-take and is recoverable; deducting the wrong
 * packet corrupts two ingredients at once and reads as correct.
 *
 * @returns {{ ingredientId: any, quantity: number, unit: string } | null}
 */
export function resolveOptionStockLink(option, variantKey) {
  const links = option?.variantLinks;
  const generic = option?.ingredientLink?.ingredientId ? option.ingredientLink : null;

  if (!Array.isArray(links) || links.length === 0) return generic;
  // Per-size links exist but the line never recorded a size (item has no
  // variants, or an order punched before sizes were added) — the map cannot be
  // applied, so behave exactly as before.
  if (!variantKey) return generic;

  const hit = links.find((l) => String(l?.variantKey) === String(variantKey) && l?.ingredientId);
  if (!hit) return null;
  return { ingredientId: hit.ingredientId, quantity: hit.quantity, unit: hit.unit };
}
