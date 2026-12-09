/**
 * Editorial policy for page content: the rules website/lib/*.test.js enforce
 * against website/data/ today, moved here so they keep holding once that data
 * lives in the CMS (spec, "Content policy").
 *
 *   SITEWIDE — the whole-tree sweeps in pricing.test.js, which scan every
 *              file and so apply to every page's content.
 *   POLICIES — page-specific rules keyed by schemaKey. Each cutover wave
 *              ports the rules its pages' tests carry (pricing.test.js,
 *              competitors.test.js, platformPages.test.js) in the same change
 *              that adds the schema. Each rule applies to exactly the pages
 *              and fields its source test covers — none is widened.
 *
 * A rule is (content, { schema, route }) → [{ rule, path, message }], with
 * `message` a predicate fragment like the validator's.
 */

import { contentStrings } from './strings.js';
import { PRICE_FROM } from '../siteConstants.js';
import { LEGAL_POLICIES } from './legal.js';
import { PRICING_POLICIES } from './pricing.js';

/** Same pattern website/lib/pricing.test.js sweeps the source tree with. */
const PRICE_FIGURE = /₹\s?\d[\d,]{2,}/g;
/** Same pattern as pricing.test.js "nothing still boasts about publishing full pricing". */
const PRICING_BOAST = /(price|pricing|plan|number|cost)[^.\n]{0,60}\b(is on the (web)?site|published in full|every plan and (every )?(price|number)|without booking a call|no figure you have to book)/i;

const topLevel = (path) => path.split(/[.[]/)[0];

function priceFigures(content, { schema }) {
  const exempt = new Set(schema.priceFigureExempt || []);
  const errors = [];
  for (const { path, value } of contentStrings(schema, content)) {
    if (exempt.has(topLevel(path))) continue;
    for (const figure of value.match(PRICE_FIGURE) || []) {
      if (figure.replace(/\s/g, '') !== PRICE_FROM) {
        errors.push({ rule: 'price_figure', path, message: `states ${figure}. The only price the site publishes is ${PRICE_FROM} — use {priceFrom}` });
      }
    }
  }
  return errors;
}

function pricingBoasts(content, { schema }) {
  const errors = [];
  for (const { path, value } of contentStrings(schema, content)) {
    if (value.split('\n').some((line) => PRICING_BOAST.test(line))) {
      errors.push({ rule: 'pricing_boast', path, message: 'claims the full price is published. The site publishes a starting figure and quotes the rest' });
    }
  }
  return errors;
}

export const SITEWIDE = [priceFigures, pricingBoasts];

export const POLICIES = {
  legal: LEGAL_POLICIES,
  pricing: PRICING_POLICIES,
};

export function checkContent({ schema, content, route = '', policies = POLICIES }) {
  const own = Object.hasOwn(policies, schema.key) ? policies[schema.key] : [];
  return [...SITEWIDE, ...own].flatMap((rule) => rule(content, { schema, route }));
}
