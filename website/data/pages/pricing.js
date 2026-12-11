/**
 * /pricing in the shape of the "pricing" schema. The reasons, the plan list,
 * the FAQ and the comparison tables come from data/pricing.js; the headings
 * and buttons were inline in app/pricing/page.js. The price is written as
 * tokens so the CMS can never state a stale one.
 */

import { IN_EVERY_PLAN, WHY_QUOTED, PRICING_FAQS, TIERS } from '../pricing.js';

export const PRICING_PAGE = {
  hero: {
    eyebrow: 'Pricing',
    title: 'Starts at {priceFrom}',
    titleAccent: '{pricePeriod}.',
    sub: 'Per outlet, with unlimited devices and unlimited staff logins. No setup fee, no hardware to buy from us, and no commission on your own orders. What it comes to for you depends on what you actually run, so we quote it in fifteen minutes rather than guess it on a page.',
    quoteCta: 'Get your number',
    exploreCta: 'See what it does first',
  },
  why: {
    title: 'Why we quote it',
    sub: 'A missing price usually means an expensive one, so here is the actual reason.',
    items: WHY_QUOTED.map((w) => ({ title: w.title, line: w.line })),
  },
  tiersIntro: {
    title: 'What separates the tiers',
    sub: 'The number is quoted, but what you would actually be getting is not a secret. Pick the kind of place you run and here is every tier, line by line, read off the same config the product gates on.',
  },
  segments: TIERS.map((s) => ({
    key: s.key,
    label: s.label,
    blurb: s.blurb,
    tiers: [...s.tiers],
    groups: s.groups.map((g) => ({
      title: g.title,
      rows: g.rows.map((r) => ({ label: r.label, cells: [...r.cells] })),
    })),
    note: s.note ?? '',
  })),
  matrixFooter: 'Which tier fits is the thing the call settles — along with the number.',
  everyPlan: {
    title: 'In it at every size',
    sub: 'Whatever your quote comes to, none of this is the upgrade. It is the floor.',
    items: [...IN_EVERY_PLAN],
  },
  faqTitle: 'Questions people actually ask',
  faqs: PRICING_FAQS.map((f) => ({ q: f.q, a: f.a })),
  quote: {
    title: 'Get your number.',
    sub: 'Fifteen minutes on your own menu and your own channels, and you leave with one figure for the year — including when the answer is that you need less than you thought.',
  },
};
