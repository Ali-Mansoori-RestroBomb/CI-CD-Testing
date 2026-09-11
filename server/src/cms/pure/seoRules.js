/**
 * SEO rules for static pages and blog posts. Two levels:
 *
 *   normalizeSeo — shape. Runs on every draft save; a draft may be unfinished
 *                  but never malformed.
 *   checkSeo     — policy. Blocking errors run at approve and again in the
 *                  website's prebuild; warnings are advice and never block.
 */

import { isCompareRoute } from './siteRoutes.js';
import { tokenProblems } from './tokens.js';
import { PRICE_FROM } from './siteConstants.js';

export const SEO_FIELDS = ['metaTitle', 'metaDescription', 'canonical', 'ogTitle', 'ogDescription', 'ogImage', 'noindex'];
export const SEO_TEXT_FIELDS = ['metaTitle', 'metaDescription', 'ogTitle', 'ogDescription'];

/** Same list the blog has refused in titles since before the CMS. */
export const COMPETITOR_PATTERN = /\b(Petpooja|DotPe|POSist|Posist|Torqus)\b/;

const OWN_DOMAIN = /^https:\/\/restrobomb\.com(\/\S*)?$/;
const BRAND_SUFFIX = /\|\s*RestroBomb/i;
/** Same pattern website/lib/pricing.test.js sweeps the source tree with. */
const PRICE_FIGURE = /₹\s?\d[\d,]{2,}/g;
/** Hard caps: past these a value is junk, not a long title. */
const MAX_CHARS = { metaTitle: 200, metaDescription: 1000, canonical: 500, ogTitle: 200, ogDescription: 1000, ogImage: 1000 };
/** Where search results truncate — advice only. */
const ADVISED = { metaTitle: 60, metaDescription: 160 };

export function emptySeo() {
  return { metaTitle: '', metaDescription: '', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false };
}

export function normalizeSeo(input) {
  const errors = [];
  const add = (rule, field, message) => errors.push({ rule, field, message });
  const seo = emptySeo();

  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    add('bad_type', 'seo', 'SEO settings must be an object.');
    return { seo, errors };
  }

  for (const field of SEO_FIELDS) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    if (field === 'noindex') {
      if (typeof value !== 'boolean') add('bad_type', field, 'noindex must be true or false.');
      else seo.noindex = value;
      continue;
    }
    if (typeof value !== 'string') {
      add('bad_type', field, `${field} must be text.`);
      continue;
    }
    const trimmed = value.trim();
    if (trimmed.length > MAX_CHARS[field]) add('too_long', field, `${field} is over ${MAX_CHARS[field]} characters.`);
    else seo[field] = trimmed;
  }
  return { seo, errors };
}

export function checkSeo(seo, { route = '' } = {}) {
  const errors = [];
  const warnings = [];
  const err = (rule, field, message) => errors.push({ rule, field, message });
  const text = (field) => (typeof seo?.[field] === 'string' ? seo[field].trim() : '');

  const canonical = text('canonical');
  if (canonical && !OWN_DOMAIN.test(canonical)) {
    err('canonical_off_domain', 'canonical',
      'Canonical must be left blank (this page) or be an https://restrobomb.com/… address. Pointing it anywhere else tells Google to drop this page.');
  }

  for (const field of ['metaTitle', 'ogTitle']) {
    if (BRAND_SUFFIX.test(text(field))) {
      err('brand_repeated', field, `${field} repeats "| RestroBomb", which the site's title template already appends.`);
    }
  }

  for (const field of SEO_TEXT_FIELDS) {
    const value = text(field);
    if (!isCompareRoute(route)) {
      const m = value.match(COMPETITOR_PATTERN);
      if (m) err('competitor_named', field, `${field} names a competitor ("${m[1]}"). Only the /vs/ comparison pages may.`);
    }
    for (const figure of value.match(PRICE_FIGURE) || []) {
      if (figure.replace(/\s/g, '') !== PRICE_FROM) {
        err('price_figure', field, `${field} states ${figure}. The only price the site publishes is ${PRICE_FROM} — use {priceFrom}.`);
      }
    }
    for (const problem of tokenProblems(value, route)) err('bad_token', field, problem);
    if (ADVISED[field] && value.length > ADVISED[field]) {
      warnings.push({ rule: 'long', field, message: `${field} is ${value.length} characters; search results usually cut off after about ${ADVISED[field]}.` });
    }
  }

  const ogImage = text('ogImage');
  if (ogImage && !/^https:\/\//.test(ogImage)) {
    err('og_image_not_https', 'ogImage', 'The social image must be an https:// address.');
  }

  return { errors, warnings };
}
