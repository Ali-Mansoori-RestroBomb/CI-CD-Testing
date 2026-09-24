/**
 * Pricing-page policy, ported from website/lib/pricing.test.js — which keeps
 * holding data/pricing.js to the same rules until that file is deleted. Each
 * rule covers exactly the fields its original test covers; the minimum list
 * lengths ("at least six things in every plan", "at least three reasons")
 * are the schema's `min`s.
 */

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
const UPTIME = /\b(SLA|uptime|\d+(\.\d+)?\s*%\s*(uptime|availability))\b/i;
const PERIOD = /\b(per month|a month|\/mo|per year|a year)\b/i;
const WHY_NOT_HERE = /why.*(not|quote)/i;

function allStrings(value, path, out = []) {
  if (typeof value === 'string') out.push({ path, value });
  else if (Array.isArray(value)) value.forEach((v, i) => allStrings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) allStrings(v, path ? `${path}.${k}` : k, out);
  }
  return out;
}

function eachRow(content, fn) {
  (content.segments || []).forEach((s, si) => (s.groups || []).forEach((g, gi) => (g.rows || []).forEach((r, ri) => {
    fn({ segment: s, group: g, row: r, path: `segments[${si}].groups[${gi}].rows[${ri}]` });
  })));
}

/** "every comparison row has one cell per tier" */
export function oneCellPerTier(content) {
  const errors = [];
  eachRow(content, ({ segment, row, path }) => {
    const cells = row.cells || [];
    const tiers = segment.tiers || [];
    if (cells.length !== tiers.length) {
      errors.push({ rule: 'tier_cells', path: `${path}.cells`, message: `has ${cells.length} cells for ${tiers.length} tiers — one per tier` });
    }
  });
  return errors;
}

/** "no comparison row is identical across every tier" — a ticked row may sit beside rows that vary. */
export function noRowSameEverywhere(content) {
  const errors = [];
  eachRow(content, ({ group, row, path }) => {
    const [first, ...rest] = row.cells || [];
    if (!rest.every((c) => c === first)) return;
    if (first === true && (group.rows || []).some((other) => new Set(other.cells).size > 1)) return;
    errors.push({ rule: 'tier_row_same', path, message: 'is the same in every tier, so it shows no difference — it belongs in "In it at every size"' });
  });
  return errors;
}

/** "the tier comparison never carries a price" */
export function noPriceInMatrix(content) {
  const errors = [];
  for (const { path, value } of allStrings(content.segments, 'segments')) {
    if (value.includes('₹')) errors.push({ rule: 'tier_price', path, message: 'states a price — the comparison shows what each tier includes, never what it costs' });
    else if (PERIOD.test(value)) errors.push({ rule: 'tier_period', path, message: 'states a billing period — the comparison never carries a price' });
  }
  return errors;
}

function pricingCopy(content) {
  return [
    ...allStrings(content.everyPlan?.items, 'everyPlan.items'),
    ...allStrings(content.why?.items, 'why.items'),
    ...allStrings(content.faqs, 'faqs'),
  ];
}

/** "no emoji in the pricing copy" */
export function noEmoji(content) {
  return pricingCopy(content)
    .filter(({ value }) => EMOJI.test(value))
    .map(({ path }) => ({ rule: 'emoji', path, message: 'contains an emoji — the site draws its icons and never uses emoji' }));
}

/** "no uptime or availability figure is promised" */
export function noUptime(content) {
  return pricingCopy(content)
    .filter(({ value }) => UPTIME.test(value))
    .map(({ path }) => ({ rule: 'uptime', path, message: 'promises uptime or availability, which nothing in the product measures' }));
}

/** "the pricing page still answers … why it is quoted" — the FAQ half. */
export function asksWhyQuoted(content) {
  const asked = (content.faqs || []).some((f) => WHY_NOT_HERE.test(f?.q || ''));
  return asked ? [] : [{ rule: 'faq_why_quoted', path: 'faqs', message: 'must keep a question facing why the price is not on the page' }];
}

export const PRICING_POLICIES = [oneCellPerTier, noRowSameEverywhere, noPriceInMatrix, noEmoji, noUptime, asksWhyQuoted];
