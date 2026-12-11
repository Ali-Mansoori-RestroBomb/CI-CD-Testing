/** /book-demo's own copy. The form itself is @shared (wave 3). */

import { text, list } from '../fields.js';

export default {
  key: 'bookDemo',
  version: 1,
  tokens: [],
  fields: {
    title: text({ max: 80 }),
    sub: text({ max: 200 }),
    reassurance: list({ min: 1, max: 6, item: text({ max: 80 }) }),
    chatPrompt: text({ max: 40 }),
    chatLink: text({ max: 40 }),
  },
};
