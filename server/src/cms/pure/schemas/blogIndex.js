/** The /blog index page's own copy. The posts are edited in the blog CMS. */

import { text, textarea, group } from '../fields.js';

export default {
  key: 'blogIndex',
  version: 1,
  tokens: [],
  fields: {
    hero: group({
      eyebrow: text({ max: 40 }),
      title: text({ max: 80 }),
      titleAccent: text({ max: 60 }),
      sub: textarea({ max: 400 }),
    }),
    emptyState: text({ max: 80 }),
  },
};
