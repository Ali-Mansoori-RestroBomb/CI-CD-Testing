/**
 * /pricing. The price itself is code-owned and written as {tokens}; the
 * comparison's segments and tier names are fixed (cells line up with them),
 * and its groups, rows and cells are free lists held in line by Pricing policy
 * (policy/pricing.js).
 */

import { text, textarea, list, group, locked, cell } from '../fields.js';

export default {
  key: 'pricing',
  version: 1,
  tokens: ['priceFrom', 'pricePeriod', 'priceLine'],
  fields: {
    hero: group({
      eyebrow: text({ max: 40 }),
      title: text({ max: 60 }),
      titleAccent: text({ max: 40 }),
      sub: textarea({ max: 600 }),
      quoteCta: text({ max: 40 }),
      exploreCta: text({ max: 40 }),
    }),
    why: group({
      title: text({ max: 80 }),
      sub: textarea({ max: 300 }),
      items: list({ min: 3, item: group({ title: text({ max: 120 }), line: textarea({ max: 600 }) }) }),
    }),
    tiersIntro: group({
      title: text({ max: 80 }),
      sub: textarea({ max: 400 }),
    }),
    segments: list({
      fixed: true,
      item: group({
        key: locked(),
        label: text({ max: 30 }),
        blurb: textarea({ max: 300 }),
        tiers: list({ fixed: true, item: text({ max: 20 }) }),
        groups: list({
          min: 1,
          item: group({
            title: text({ max: 60 }),
            rows: list({
              min: 1,
              item: group({
                label: text({ max: 120 }),
                cells: list({ min: 1, max: 3, item: cell({ max: 30 }) }),
              }),
            }),
          }),
        }),
        note: textarea({ max: 600, optional: true }),
      }),
    }),
    matrixFooter: text({ max: 160 }),
    everyPlan: group({
      title: text({ max: 80 }),
      sub: textarea({ max: 300 }),
      items: list({ min: 6, item: text({ max: 160 }) }),
    }),
    faqTitle: text({ max: 80 }),
    faqs: list({ min: 1, item: group({ q: text({ max: 200 }), a: textarea({ max: 1500 }) }) }),
    quote: group({
      title: text({ max: 60 }),
      sub: textarea({ max: 400 }),
    }),
  },
};
