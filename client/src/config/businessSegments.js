/** Owner-facing business type (segment) metadata — read-only in Settings / Kitchen Settings. */

export const BUSINESS_SEGMENTS = [
  { value: 'cafe', label: 'Cafe', desc: 'Counter service, simple menu', emoji: '☕' },
  { value: 'qsr', label: 'QSR / Fast food', desc: 'Counter, kiosk, tokens & combos', emoji: '🍔' },
  { value: 'cloud_kitchen', label: 'Cloud Kitchen', desc: 'Delivery only, no tables', emoji: '🏠' },
  { value: 'restro', label: 'Restaurant', desc: 'Full table service, multi-course', emoji: '🍽️' },
  { value: 'restro_hotel', label: 'Restaurant + Hotel', desc: 'Hotel dining + rooms', emoji: '🏨' },
  { value: 'bar_restro', label: 'Bar + Restaurant', desc: 'Bar and food', emoji: '🍺' },
  { value: 'bar_restro_hotel', label: 'Bar + Restaurant + Hotel', desc: 'Bar, food, and rooms', emoji: '🍺' },
  { value: 'other', label: 'Other', desc: 'Custom setup', emoji: '📦' },
];
console.log(1);

export function getBusinessSegmentMeta(segment) {
  if (segment == null || segment === '') {
    return { label: 'Not set', desc: 'Complete setup to choose your business type.', emoji: '' };
  }
  const row = BUSINESS_SEGMENTS.find((s) => s.value === segment);
  if (row) return row;
  return { label: String(segment), desc: '', emoji: '' };
}
