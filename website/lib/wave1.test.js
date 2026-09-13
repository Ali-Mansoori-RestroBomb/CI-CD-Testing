// Wave 1 (Plan 3): each page's copy gathered into the shape of its schema.
// lib/schemaData.test.js proves each fits its schema and meets policy; these
// prove each one gathers today's copy rather than something else.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { CODE_CONTENT } from './codeContent.js';
import { PRIVACY, TERMS, LEGAL_UPDATED } from '../data/legal.js';
import { GLOSSARY } from '../data/glossary.js';
import { FAQ_CATEGORIES } from '../data/faqs.js';
import { IN_EVERY_PLAN, WHY_QUOTED, PRICING_FAQS, TIERS, PRICE_LINE } from '../data/pricing.js';
import { resolveContentTokens } from './content.js';
import { tokenValues } from './seo/tokens.js';
import { JOURNEYS } from '../data/journeys.js';

describe('/privacy and /terms', () => {
  test('carry every section of today\'s policy, dated as today', () => {
    for (const [route, source] of [['/privacy', PRIVACY], ['/terms', TERMS]]) {
      const page = CODE_CONTENT[route];
      assert.ok(page, `${route} has no code content`);
      assert.equal(page.slug, source.slug);
      assert.equal(page.title, source.title);
      assert.equal(page.intro, source.intro);
      assert.equal(page.updated, LEGAL_UPDATED);
      assert.deepEqual(page.sections, source.sections.map((s) => ({ h: s.h, p: s.p })));
    }
  });
});

describe('/glossary', () => {
  test('carries every term of today\'s glossary, in order, with today\'s heading', () => {
    const page = CODE_CONTENT['/glossary'];
    assert.ok(page, '/glossary has no code content');
    assert.equal(page.hero.eyebrow, 'Glossary');
    assert.equal(page.hero.title, 'The words the software uses,');
    assert.equal(page.hero.titleAccent, 'in plain ones.');
    assert.equal(page.seeItWorking, 'See it working');
    assert.deepEqual(page.terms, GLOSSARY.map((t) => ({ term: t.term, full: t.full ?? '', definition: t.definition, related: t.related ?? '' })));
  });
});

describe('/faq', () => {
  test('carries every category and question of today\'s FAQ, in order', () => {
    const page = CODE_CONTENT['/faq'];
    assert.ok(page, '/faq has no code content');
    assert.equal(page.hero.title, 'Everything people ask');
    assert.equal(page.hero.titleAccent, 'before they sign.');
    assert.deepEqual(page.categories, FAQ_CATEGORIES.map((c) => ({ id: c.id, title: c.title, questions: c.questions.map((q) => ({ q: q.q, a: q.a })) })));
    assert.equal(page.closing.title, 'Still something unanswered?');
  });
});

describe('/blog', () => {
  test('carries the index page\'s own heading and empty state', () => {
    const page = CODE_CONTENT['/blog'];
    assert.ok(page, '/blog has no code content');
    assert.deepEqual(page.hero, {
      eyebrow: 'Writing',
      title: 'How the job actually',
      titleAccent: 'gets done.',
      sub: 'Notes on running the floor, the pass and the store — written against the same product the rest of this site shows you.',
    });
    assert.equal(page.emptyState, 'Nothing under that topic yet.');
  });
});

describe('/book-demo', () => {
  test('carries the page\'s heading, reassurance list and chat line', () => {
    const page = CODE_CONTENT['/book-demo'];
    assert.ok(page, '/book-demo has no code content');
    assert.deepEqual(page, {
      title: 'Book a 15-minute demo.',
      sub: 'We’ll take an order by voice while you watch.',
      reassurance: ['A live voice order during the call', 'An exact pricing quote on the spot', 'No obligation, no card, no pressure'],
      chatPrompt: 'Prefer chat?',
      chatLink: 'WhatsApp us instead',
    });
  });
});

describe('/pricing', () => {
  test('carries today\'s reasons, plan list, FAQ and every comparison table', () => {
    const page = CODE_CONTENT['/pricing'];
    assert.ok(page, '/pricing has no code content');
    assert.deepEqual(page.why.items, WHY_QUOTED.map((w) => ({ title: w.title, line: w.line })));
    assert.deepEqual(page.everyPlan.items, IN_EVERY_PLAN);
    assert.deepEqual(page.faqs.map((f) => f.q), PRICING_FAQS.map((f) => f.q));
    assert.deepEqual(page.segments.map((s) => s.key), TIERS.map((t) => t.key));
    assert.deepEqual(page.segments[0].groups[0].rows[0], { label: TIERS[0].groups[0].rows[0].label, cells: TIERS[0].groups[0].rows[0].cells });
  });

  test('the price is written as tokens, and resolves to today\'s figure', () => {
    const page = CODE_CONTENT['/pricing'];
    assert.equal(page.hero.title, 'Starts at {priceFrom}');
    assert.equal(page.hero.titleAccent, '{pricePeriod}.');
    assert.match(page.faqs[0].a, /\{priceLine\} is the floor/);
    const resolved = resolveContentTokens(page, tokenValues('/pricing'));
    assert.ok(resolved.faqs[0].a.includes(`${PRICE_LINE} is the floor`));
  });
});

describe('/', () => {
  test('carries the rail, the twelve skills, every journey and the FAQ', () => {
    const page = CODE_CONTENT['/'];
    assert.ok(page, '/ has no code content');
    assert.deepEqual(page.sections.map((s) => s.id), ['counter-flow', 'guest-order', 'delivery', 'kiosk', 'brain', 'marketing', 'compare', 'finale']);
    assert.equal(page.brain.skills.length, 12);
    assert.deepEqual(Object.keys(page.journeys), Object.keys(JOURNEYS));
    assert.deepEqual(page.journeys.floor[0], { char: 'CharOwner', label: 'You see the floor', cta: 'Tap Spot 4', enter: null, cut: false });
    assert.equal(page.faqs[0].question, 'What is RestroBomb?');
  });

  test('the price is written as tokens, and resolves to today\'s figure', () => {
    const page = CODE_CONTENT['/'];
    assert.equal(page.pricingAnchor.line, '{priceLine}, quoted per outlet.');
    const resolved = resolveContentTokens(page, tokenValues('/'));
    assert.equal(resolved.pricingAnchor.line, `${PRICE_LINE}, quoted per outlet.`);
    assert.ok(resolved.faqs.some((f) => f.answer.startsWith('It starts at ₹6,500 a year')));
  });
});
