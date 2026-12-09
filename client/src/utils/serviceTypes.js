/**
 * Which channels a menu item may be sold in, on the staff POS screens.
 *
 * ONE place, because three screens ask the same question and drifting answers
 * would be invisible until a kitchen got the wrong ticket.
 *
 * Not to be confused with `channelPrice.js`, which also says "channel" but means
 * something else: it has two values (delivery folds into takeaway) and decides
 * PRICE. This has three and decides WHETHER THE ITEM IS SELLABLE. Wiring the
 * pricing channel in here would silently make delivery behave as takeaway.
 */
export const SERVICE_TYPES = ['dine_in', 'takeaway', 'delivery'];

export const SERVICE_TYPE_LABELS = {
  dine_in: 'Dine-in',
  takeaway: 'Takeaway',
  delivery: 'Delivery',
};

/**
 * Absent or empty means every channel. This is the client half of the
 * no-regression guarantee: an item that predates the feature is sellable
 * exactly where it was before.
 */
export function itemAllowedIn(item, channel) {
  const st = item?.serviceTypes;
  if (!Array.isArray(st) || st.length === 0) return true;
  return st.includes(channel);
}

/** Delivery wins — a screen can hold isTakeaway from an earlier punch. */
export function channelFor({ isDelivery = false, isTakeaway = false } = {}) {
  if (isDelivery) return 'delivery';
  if (isTakeaway) return 'takeaway';
  return 'dine_in';
}

export function splitByChannel(items, channel) {
  const shown = [];
  const hidden = [];
  for (const item of items || []) {
    (itemAllowedIn(item, channel) ? shown : hidden).push(item);
  }
  return { shown, hidden };
}

/**
 * Describes the CURRENT channel, not the item's setting. In Takeaway mode the
 * hidden items are the ones that are not takeaway — phrasing it the other way
 * round sends staff looking in the wrong place.
 */
export function hiddenHint(count, channel) {
  if (!count) return '';
  const label = SERVICE_TYPE_LABELS[channel]?.toLowerCase() ?? channel;
  return count === 1
    ? `1 item is not available for ${label}`
    : `${count} items are not available for ${label}`;
}

export function blockedNames(cart, menuById, channel) {
  const names = [];
  for (const line of cart || []) {
    const id = String(line.menuItemId ?? line._id ?? '');
    const item = menuById.get(id);
    if (item && !itemAllowedIn(item, channel)) names.push(item.name);
  }
  return names;
}

/**
 * Names the channel being switched TO rather than the item's restriction —
 * "Thali is dine-in only" is wrong for an item that is dine-in and delivery but
 * not takeaway, whereas "cannot be sold as Takeaway" is always true.
 */
export function blockedMessage(names, channel) {
  if (!names?.length) return '';
  const label = SERVICE_TYPE_LABELS[channel] ?? channel;
  if (names.length === 1) return `${names[0]} cannot be sold as ${label} — remove it to switch.`;
  return `${names[0]} and ${names.length - 1} others cannot be sold as ${label} — remove them to switch.`;
}

/** Names the restriction, never a count — "2 channels" says nothing useful. */
export function restrictionBadge(serviceTypes) {
  if (!Array.isArray(serviceTypes)) return '';
  if (serviceTypes.length === 0 || serviceTypes.length === SERVICE_TYPES.length) return '';
  if (serviceTypes.length === 1) return `${SERVICE_TYPE_LABELS[serviceTypes[0]]} only`;
  const missing = SERVICE_TYPES.find((t) => !serviceTypes.includes(t));
  return `No ${SERVICE_TYPE_LABELS[missing].toLowerCase()}`;
}
