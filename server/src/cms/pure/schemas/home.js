/**
 * The homepage. Structure that points at code is fixed: the section rail
 * (ids the page renders), the brain's twelve skills, and each frame
 * sequence's journey (one step per captured frame, each naming a drawn
 * character). Copy and the lists that are only copy are free.
 */

import { text, textarea, list, group, locked } from '../fields.js';

const intro = () => group({
  eyebrow: text({ max: 80 }),
  title: text({ max: 120 }),
  sub: textarea({ max: 700 }),
  note: text({ max: 40, optional: true }),
});

const journey = () => list({
  fixed: true,
  item: group({
    char: locked(),
    label: text({ max: 24 }),
    cta: text({ max: 40, optional: true }),
    enter: locked(),
    cut: locked(),
  }),
});

const segment = () => group({
  title: text({ max: 80 }),
  pains: list({ min: 1, max: 5, item: text({ max: 120 }) }),
  href: locked(),
});

export default {
  key: 'home',
  version: 1,
  tokens: ['priceFrom', 'pricePeriod', 'priceLine', 'outletsLive'],
  fields: {
    sections: list({ fixed: true, item: group({ id: locked(), label: text({ max: 30 }) }) }),
    hero: group({
      eyebrow: text({ max: 80 }),
      headline: textarea({ max: 120 }),
      headlineAccent: text({ max: 40 }),
      sub: textarea({ max: 300 }),
      ctaPrimary: text({ max: 40 }),
      ctaSecondary: text({ max: 40 }),
      panelTitle: text({ max: 60 }),
      panelTitleHindi: text({ max: 60 }),
      panelSample: text({ max: 60 }),
      panelNote: text({ max: 160 }),
    }),
    trustLine: text({ max: 120 }),
    counterFlow: intro(),
    guestOrder: intro(),
    delivery: intro(),
    kiosk: intro(),
    brain: group({
      eyebrow: text({ max: 80 }),
      title: text({ max: 120 }),
      sub: textarea({ max: 700 }),
      caveat: textarea({ max: 400 }),
      dayTitle: text({ max: 40 }),
      day: list({
        min: 1,
        max: 8,
        item: group({
          time: text({ max: 10 }),
          label: text({ max: 40 }),
          line: textarea({ max: 200 }),
          skill: text({ max: 60 }),
        }),
      }),
      skillsTitle: text({ max: 80 }),
      skillsNote: text({ max: 120 }),
      skills: list({ fixed: true, item: group({ name: text({ max: 40 }), line: text({ max: 160 }) }) }),
      cta: text({ max: 60 }),
    }),
    marketing: intro(),
    compare: group({
      eyebrow: text({ max: 80 }),
      title: text({ max: 120 }),
      sub: textarea({ max: 700 }),
    }),
    howItWorks: group({
      title: text({ max: 80 }),
      steps: list({ min: 1, max: 6, item: group({ title: text({ max: 80 }), desc: textarea({ max: 300 }) }) }),
    }),
    fork: group({
      title: text({ max: 80 }),
      prompt: text({ max: 40 }),
      cta: text({ max: 40 }),
      cafes: segment(),
      restaurants: segment(),
    }),
    pricingAnchor: group({
      line: text({ max: 120 }),
      note: textarea({ max: 300 }),
      pricingCta: text({ max: 40 }),
      demoCta: text({ max: 40 }),
    }),
    finale: group({
      title: text({ max: 80 }),
      sub: text({ max: 200 }),
    }),
    faqs: list({ min: 1, item: group({ question: text({ max: 200 }), answer: textarea({ max: 1500 }) }) }),
    journeys: group({
      floor: journey(),
      guest: journey(),
      delivery: journey(),
      kiosk: journey(),
      marketing: journey(),
      'floor-m': journey(),
      'marketing-m': journey(),
    }),
  },
};
