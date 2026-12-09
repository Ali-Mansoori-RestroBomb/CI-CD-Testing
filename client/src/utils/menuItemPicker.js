// client/src/utils/menuItemPicker.js
//
// Shared with OrderScreen.jsx: does a menu item need the ItemPickerSheet, or
// can it be added to the cart directly? Lifted out so Super Flash POS (and any
// future punch screen) makes the same decision OrderScreen already does,
// instead of re-deriving it and drifting.

/** True when the item's variants are AC/non-AC zone-based (auto-picked from spot.isAc, no picker). */
export function isZoneMenuItem(item) {
  const pv = Array.isArray(item?.priceVariants) ? item.priceVariants : [];
  return (
    item?.variantType === 'zone' ||
    (pv.length > 0 && pv.some((v) => v?.key === 'ac' || v?.key === 'non_ac'))
  );
}

/**
 * True when the item requires the picker: non-zone priceVariants.length > 1
 * (portion/serving/custom), any modifierGroups, or any upsell items.
 * `isChannelItem` is passed in rather than imported to avoid a circular
 * dependency with channelPrice.js (already imported by both call sites).
 */
export function needsPicker(item, isChannelItem, { upsell = true } = {}) {
  const pv = Array.isArray(item?.priceVariants) ? item.priceVariants : [];
  const mg = Array.isArray(item?.modifierGroups) ? item.modifierGroups : [];
  // With upsell off for this POS, "Goes well with" items alone must not open the picker.
  const up = upsell && Array.isArray(item?.upsellItemIds) ? item.upsellItemIds : [];
  return mg.length > 0 || up.length > 0 || (pv.length > 1 && !isZoneMenuItem(item) && !isChannelItem(item));
}

/** True only for a real size or add-on group (needsPicker minus the upsell-only case).
 *  Drives the on-card control: options → qty badge; no options → inline stepper. */
export function hasOptions(item) {
  const pv = Array.isArray(item?.priceVariants) ? item.priceVariants : [];
  const mg = Array.isArray(item?.modifierGroups) ? item.modifierGroups : [];
  return mg.length > 0 || (pv.length > 1 && !isZoneMenuItem(item));
}
