/**
 * Which service channels a menu item may be sold in.
 *
 * ABSENT MEANS ALL THREE. That is the whole reason existing menu items need no
 * backfill and no behaviour change — Mongoose does not write an absent default
 * onto documents that predate the field, so an unmigrated item has no value
 * here and reads as unrestricted everywhere.
 *
 * An empty array is refused rather than stored, so "absent = everything" and
 * "empty = nothing" never have to be told apart.
 */
export const SERVICE_TYPES = ['dine_in', 'takeaway', 'delivery'];

/**
 * @returns {{ok: true, action: 'ignore'|'clear'}
 *         | {ok: true, action: 'set', value: string[]}
 *         | {ok: false, error: string}}
 *
 * 'ignore' and 'clear' are deliberately distinct. An update body that omits the
 * key must leave the field alone; one that sends null must remove it. Collapsing
 * both to undefined would make it impossible to un-restrict an item.
 */
export function normalizeServiceTypes(input) {
  if (input === undefined) return { ok: true, action: 'ignore' };
  if (input === null) return { ok: true, action: 'clear' };
  if (!Array.isArray(input)) return { ok: false, error: 'serviceTypes must be an array' };

  const cleaned = [...new Set(input.map((v) => String(v)))];
  if (cleaned.length === 0) return { ok: false, error: 'Pick at least one service type' };

  const bad = cleaned.find((t) => !SERVICE_TYPES.includes(t));
  if (bad) return { ok: false, error: `Unknown service type: ${bad}` };

  // All three is the same statement as "no restriction". Storing it as a full
  // array would work, but it would mean two encodings of one meaning.
  if (cleaned.length === SERVICE_TYPES.length) return { ok: true, action: 'clear' };

  // Canonical order, so the stored value never depends on click order.
  return { ok: true, action: 'set', value: SERVICE_TYPES.filter((t) => cleaned.includes(t)) };
}

/**
 * The deprecated `takeawayOnly` boolean, derived. Written on every save so that
 * code still reading it — notably SpotMap's tap-to-flip on the flag-off path —
 * keeps working. One direction only: serviceTypes is the truth.
 */
export function deriveTakeawayOnly(serviceTypes) {
  return Array.isArray(serviceTypes)
    && serviceTypes.length > 0
    && !serviceTypes.includes('dine_in');
}
