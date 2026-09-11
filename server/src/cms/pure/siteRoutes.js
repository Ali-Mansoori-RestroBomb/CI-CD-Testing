/**
 * Every page the CMS can edit. Pages are code, so editors never add routes:
 * a route appears here in the same change that adds its page file
 * (website/lib/siteRoutes.test.js fails otherwise).
 *
 * Shared by the server, website/scripts/fetch-cms-snapshot.mjs (which copies
 * it into the build snapshot) and website tests — see purity.test.js.
 *
 * contentSource: 'code' until the page's cutover wave flips it to 'cms'.
 * sitemap: null for entries that are not URLs.
 */

const monthly = (priority) => ({ priority, changeFrequency: 'monthly' });

export const SITE_ROUTES = [
  { route: '@shared', label: 'Shared blocks (nav, footer, demo form, templates)', group: 'Global', schemaKey: 'shared', contentSource: 'code', wave: 3, sitemap: null },

  { route: '/', label: 'Home', group: 'Core', schemaKey: 'home', contentSource: 'code', wave: 3, sitemap: { priority: 1.0, changeFrequency: 'weekly' } },
  { route: '/pricing', label: 'Pricing', group: 'Core', schemaKey: 'pricing', contentSource: 'code', wave: 3, sitemap: { priority: 0.9, changeFrequency: 'weekly' } },
  { route: '/book-demo', label: 'Book a demo', group: 'Core', schemaKey: 'bookDemo', contentSource: 'code', wave: 1, sitemap: monthly(0.6) },
  { route: '/roi-calculator', label: 'Software cost calculator', group: 'Core', schemaKey: 'roi', contentSource: 'code', wave: 2, sitemap: monthly(0.6) },

  { route: '/features/qr-ordering', label: 'QR ordering', group: 'Features', schemaKey: 'platform', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/features/kitchen-display', label: 'Kitchen display', group: 'Features', schemaKey: 'platform', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/features/inventory', label: 'Inventory', group: 'Features', schemaKey: 'platform', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/features/analytics', label: 'Analytics', group: 'Features', schemaKey: 'platform', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/features/ai-engine', label: 'The Brain (AI engine)', group: 'Features', schemaKey: 'brain', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },

  { route: '/for/cafes', label: 'For cafes & QSRs', group: 'Segments', schemaKey: 'segment', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/for/restaurants', label: 'For restaurants', group: 'Segments', schemaKey: 'segment', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },

  { route: '/vs/petpooja', label: 'vs Petpooja', group: 'Compare', schemaKey: 'compare', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/vs/dotpe', label: 'vs DotPe', group: 'Compare', schemaKey: 'compare', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/vs/posist', label: 'vs POSist', group: 'Compare', schemaKey: 'compare', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },

  { route: '/faq', label: 'FAQ', group: 'Resources', schemaKey: 'faq', contentSource: 'code', wave: 1, sitemap: monthly(0.7) },
  { route: '/glossary', label: 'Glossary', group: 'Resources', schemaKey: 'glossary', contentSource: 'code', wave: 1, sitemap: monthly(0.6) },
  { route: '/blog', label: 'Blog index', group: 'Resources', schemaKey: 'blogIndex', contentSource: 'code', wave: 1, sitemap: { priority: 0.7, changeFrequency: 'weekly' } },
  { route: '/chotu', label: 'Chotu (voice)', group: 'Resources', schemaKey: 'chotu', contentSource: 'code', wave: 3, sitemap: monthly(0.7) },

  { route: '/privacy', label: 'Privacy policy', group: 'Legal', schemaKey: 'legal', contentSource: 'code', wave: 1, sitemap: { priority: 0.3, changeFrequency: 'yearly' } },
  { route: '/terms', label: 'Terms of service', group: 'Legal', schemaKey: 'legal', contentSource: 'code', wave: 1, sitemap: { priority: 0.3, changeFrequency: 'yearly' } },
];

export const PAGE_ROUTES = SITE_ROUTES.filter((r) => r.route.startsWith('/'));

export function routeEntry(route) {
  return SITE_ROUTES.find((r) => r.route === route) || null;
}

export function isCompareRoute(route) {
  return typeof route === 'string' && route.startsWith('/vs/');
}
