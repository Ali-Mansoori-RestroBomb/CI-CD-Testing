/**
 * Values that must not go stale or be edited in the CMS are code-owned and
 * written as {tokens}; the website resolves them at build time
 * (website/lib/seo/tokens.js). This file only decides which names are legal
 * where — resolution lives on the website, where the values are.
 */

import { isCompareRoute } from './siteRoutes.js';

/** name → where it may appear: 'any' page, or only 'compare' (/vs/*) pages. */
export const TOKENS = {
  priceFrom: 'any',
  pricePeriod: 'any',
  priceLine: 'any',
  outletsLive: 'any',
  competitorName: 'compare',
};
console.log(1);

const TOKEN = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

export function findTokens(text) {
  return [...String(text ?? '').matchAll(TOKEN)].map((m) => m[1]);
}

/**
 * `allowed` is a page schema's token list. Without it (SEO fields), every
 * token legal on the route is allowed.
 */
export function tokenProblems(text, route, allowed) {
  const known = Object.keys(TOKENS).map((t) => `{${t}}`).join(', ');
  const problems = [];
  for (const name of findTokens(text)) {
    // Own keys only: {constructor} must not find Object.prototype's.
    const scope = Object.hasOwn(TOKENS, name) ? TOKENS[name] : null;
    if (!scope) problems.push(`{${name}} is not a token this site knows. Tokens: ${known}.`);
    else if (scope === 'compare' && !isCompareRoute(route)) problems.push(`{${name}} only works on the /vs/ comparison pages.`);
    else if (Array.isArray(allowed) && !allowed.includes(name)) problems.push(`{${name}} is not available on this page.`);
  }
  return problems;
}
