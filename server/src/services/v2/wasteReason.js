/**
 * The Log waste reasons — one list for the server. Same values and order as
 * REASONS in client/src/pages/owner/inventory/v2/LogWasteSheet.jsx and the
 * legacy WasteLog enum.
 */
export const WASTE_REASONS = ['spoilage', 'cooking_error', 'over_portion', 'breakage', 'expired', 'other'];

/** Separator wasteStock has always written between reason and note. */
const SEP = ' — ';

/**
 * Recover the reason from a waste row written before `StockLogV2.reason`
 * existed. The note is either the bare reason or `${reason} — ${note}`.
 * Anything else returns null — never a guess.
 */
export function parseWasteReason(note) {
  const s = String(note || '').trim();
  if (!s) return null;
  const head = s.split(SEP)[0].trim();
  return WASTE_REASONS.includes(head) ? head : null;
}
