/** /privacy and /terms. Sections and paragraphs are free lists; the slug is the route's. */

import { text, textarea, list, group, locked } from '../fields.js';

export default {
  key: 'legal',
  version: 1,
  tokens: [],
  fields: {
    slug: locked(),
    title: text({ max: 40 }),
    intro: textarea({ max: 600 }),
    updated: text({ max: 10 }),
    sections: list({
      min: 1,
      item: group({
        h: text({ max: 120 }),
        p: list({ min: 1, item: textarea({ max: 3000 }) }),
      }),
    }),
  },
};
