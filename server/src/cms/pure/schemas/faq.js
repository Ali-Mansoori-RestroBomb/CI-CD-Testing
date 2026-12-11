/**
 * /faq. Questions are a free list. Categories are keyed on their anchor id, so
 * they can be reordered and removed but not added (Plan 3, Decision 3) —
 * adding one needs a new anchor, which is a code change.
 */

import { text, textarea, list, group, locked } from '../fields.js';

export default {
  key: 'faq',
  version: 1,
  tokens: ['priceFrom', 'pricePeriod', 'priceLine', 'outletsLive'],
  fields: {
    hero: group({
      eyebrow: text({ max: 40 }),
      title: text({ max: 80 }),
      titleAccent: text({ max: 60 }),
      sub: textarea({ max: 400 }),
    }),
    categories: list({
      min: 1,
      item: group({
        id: locked(),
        title: text({ max: 60 }),
        questions: list({ min: 1, item: group({ q: text({ max: 200 }), a: textarea({ max: 2000 }) }) }),
      }),
    }),
    closing: group({
      title: text({ max: 80 }),
      sub: textarea({ max: 300 }),
    }),
  },
};
