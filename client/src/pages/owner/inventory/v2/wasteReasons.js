/**
 * Log waste reasons — same values and order as WASTE_REASONS in
 * server/src/services/v2/wasteReason.js.
 */
export const REASONS = [
  ['spoilage', 'Spoilage'],
  ['cooking_error', 'Cooking Error'],
  ['over_portion', 'Over Portion'],
  ['breakage', 'Breakage'],
  ['expired', 'Expired'],
  ['other', 'Other'],
];
const LABEL = Object.fromEntries(REASONS);
export const reasonLabel = (v) => (v === 'not_recorded' ? 'Reason not recorded' : LABEL[v] || v);
