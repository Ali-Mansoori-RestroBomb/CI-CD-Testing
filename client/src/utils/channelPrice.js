/**
 * Channel pricing — a dine-in price and a takeaway price on the same item.
 *
 * Some outlets print two price lists for the same dish (Kill Your Cravings sells a
 * Classic Red Pav Bhaji at ₹230 on the table and ₹210 packed). Modelling that as an
 * ordinary size variant would force staff to pick the right one on EVERY line, and the
 * order's own Dine-in/Takeaway toggle would have no effect on price.
 *
 * So these behave like the AC/non-AC zone variants instead: detected by key, resolved
 * automatically from the order's channel, and never shown in the variant picker.
 */

export const CHANNEL_KEYS = ['dinein', 'takeaway'];
const DEFAULT_CHANNEL = 'dinein';

/**
 * The two channel rows, in the order they must be stored.
 *
 * Dine-in FIRST is load-bearing twice over: the item's headline `price` is saved from
 * `priceVariants[0]`, and channelVariant() falls back to DEFAULT_CHANNEL for any channel
 * it does not recognise — so a takeaway-first item would quietly price a delivery order
 * at the takeaway rate.
 */
export const CHANNEL_ROWS = [
  { key: 'dinein', label: 'Dine-in' },
  { key: 'takeaway', label: 'Takeaway' },
];

/**
 * Build the priceVariants array for a channel-priced item.
 * Blank prices fall back to `base` so a half-filled form still saves something sane.
 */
export function buildChannelVariants({ dinein, takeaway, base = 0 }) {
  const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? Number(base) || 0 : Number(v));
  return [
    { key: 'dinein', label: 'Dine-in', price: num(dinein) },
    { key: 'takeaway', label: 'Takeaway', price: num(takeaway) },
  ];
}

const variantsOf = (item) => (Array.isArray(item?.priceVariants) ? item.priceVariants : []);

/** True when this item carries dine-in / takeaway prices. */
export function isChannelItem(item) {
  return variantsOf(item).some((v) => CHANNEL_KEYS.includes(v?.key));
}

/**
 * The variant for a channel, or null when the item is not channel-priced.
 * An unrecognised channel (e.g. delivery) falls back to dine-in rather than to nothing,
 * so a caller can never end up with a priceless line.
 */
export function channelVariant(item, channel) {
  const pv = variantsOf(item);
  if (!pv.some((v) => CHANNEL_KEYS.includes(v?.key))) return null;
  const want = CHANNEL_KEYS.includes(channel) ? channel : DEFAULT_CHANNEL;
  return pv.find((v) => v?.key === want) || pv.find((v) => v?.key === DEFAULT_CHANNEL) || null;
}

/** Price for a channel, or null when the item is not channel-priced. */
export function channelPrice(item, channel) {
  const v = channelVariant(item, channel);
  if (!v) return null;
  return v.price != null ? Number(v.price) : Number(item?.price) || 0;
}
