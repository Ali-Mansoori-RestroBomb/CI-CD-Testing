/**
 * Page copy still served from code, by route, in the shape of its schema.
 * lib/content.js's getPage() returns an entry here while the route's
 * contentSource is 'code', and the CMS snapshot's content once it is 'cms' —
 * components get the same shape either way, so a cutover is a one-line
 * registry change.
 *
 * Holds wave 1's eight pages. A later wave adds its pages here in the same
 * change that reshapes their data/ exports to match their schemas, and
 * lib/schemaData.test.js proves the fit before anything is seeded.
 */

import { PRIVACY_PAGE, TERMS_PAGE } from '../data/pages/legal.js';
import { GLOSSARY_PAGE } from '../data/pages/glossary.js';
import { FAQ_PAGE } from '../data/pages/faq.js';
import { BLOG_INDEX_PAGE } from '../data/pages/blogIndex.js';
import { BOOK_DEMO_PAGE } from '../data/pages/bookDemo.js';
import { PRICING_PAGE } from '../data/pages/pricing.js';
import { HOME_PAGE } from '../data/pages/home.js';

export const CODE_CONTENT = {
  '/': HOME_PAGE,
  '/privacy': PRIVACY_PAGE,
  '/terms': TERMS_PAGE,
  '/glossary': GLOSSARY_PAGE,
  '/faq': FAQ_PAGE,
  '/blog': BLOG_INDEX_PAGE,
  '/book-demo': BOOK_DEMO_PAGE,
  '/pricing': PRICING_PAGE,
};
