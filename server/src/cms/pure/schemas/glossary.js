/** /glossary. Terms are a free list; the page groups them by first letter itself. */

import { text, textarea, url, list, group } from '../fields.js';

export default {
  key: 'glossary',
  version: 1,
  tokens: [],
  fields: {
    hero: group({
      eyebrow: text({ max: 40 }),
      title: text({ max: 80 }),
      titleAccent: text({ max: 60 }),
      sub: textarea({ max: 400 }),
    }),
    seeItWorking: text({ max: 40 }),
    terms: list({
      min: 1,
      item: group({
        term: text({ max: 60 }),
        full: text({ max: 120, optional: true }),
        definition: textarea({ max: 1500 }),
        related: url({ optional: true }),
      }),
    }),
  },
};
