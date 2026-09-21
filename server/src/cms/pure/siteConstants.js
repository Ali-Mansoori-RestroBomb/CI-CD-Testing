/**
 * The published starting price. Code-owned: the CMS references it with
 * {priceFrom} / {pricePeriod} / {priceLine} and can never change it.
 *
 * website/data/pricing.js holds the same values for the site itself (the
 * Next bundle cannot import server/); website/lib/seoDefaults.test.js asserts
 * the two agree. Change both together.
 */
export const PRICE_FROM = '₹6,500';
export const PRICE_PERIOD = 'a year';
export const PRICE_LINE = `Starts at ${PRICE_FROM} ${PRICE_PERIOD}`;
