/** /faq in the shape of the "faq" schema. Questions come from data/faqs.js. */

import { FAQ_CATEGORIES } from '../faqs.js';

export const FAQ_PAGE = {
  hero: {
    eyebrow: 'Questions',
    title: 'Everything people ask',
    titleAccent: 'before they sign.',
    sub: 'Including the ones with an awkward answer. If something you need is not here, the form at the bottom reaches a person.',
  },
  categories: FAQ_CATEGORIES.map((c) => ({
    id: c.id,
    title: c.title,
    questions: c.questions.map((q) => ({ q: q.q, a: q.a })),
  })),
  closing: {
    title: 'Still something unanswered?',
    sub: 'Ask it here and a person will answer, including when the answer is no.',
  },
};
