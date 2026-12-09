/**
 * Resolves the CMS {tokens} to the values the code owns. Which tokens are
 * legal where is decided by server/src/cms/pure/tokens.js at save time; here
 * an unknown token is a bug that fails the build rather than printing
 * "{something}" into a page title.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRICE_FROM, PRICE_PERIOD, PRICE_LINE } from '../../data/pricing.js';
import { COMPETITORS } from '../../data/competitors.js';

export function tokenValues(route = '') {
  // Read, not imported: plain Node refuses a JSON import without an import
  // attribute, and this file must work under both Node and Next.
  const stats = JSON.parse(readFileSync(join(process.cwd(), 'data', 'stats.json'), 'utf8'));
  const values = { priceFrom: PRICE_FROM, pricePeriod: PRICE_PERIOD, priceLine: PRICE_LINE, outletsLive: stats.outletsLive };
  if (route.startsWith('/vs/')) {
    const vendor = COMPETITORS[route.slice('/vs/'.length)];
    if (vendor) values.competitorName = vendor.name;
  }
  return values;
}

export function resolveTokens(text, values) {
  return String(text ?? '').replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (match, name) => {
    // Own keys only: `in` would find {constructor} on Object.prototype and
    // print a function's source into the page.
    if (!values || !Object.hasOwn(values, name)) throw new Error(`Unknown token {${name}} in "${text}"`);
    return String(values[name]);
  });
}
