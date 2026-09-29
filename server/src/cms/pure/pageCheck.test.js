// checkPage is the single gate the service (submit, approve) and the
// website's prebuild all call, so the three can never disagree.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { checkPage, contentViolation } from './pageCheck.js';
import { checkContent, SITEWIDE } from './policy/index.js';
import { contentStrings } from './policy/strings.js';
import { text, textarea, group, list, cell } from './fields.js';

const SCHEMA = {
  key: 'fixture',
  version: 1,
  tokens: ['priceFrom'],
  priceFigureExempt: ['demo'],
  fields: {
    hero: group({ title: text({ max: 80 }), sub: textarea({ max: 300, optional: true }) }),
    faqs: list({ min: 1, item: group({ q: text({ max: 200 }), a: textarea({ max: 1200 }) }) }),
    demo: group({ bill: text({ max: 80, optional: true }) }),
  },
};
const GOOD = {
  hero: { title: 'Run the floor', sub: 'From {priceFrom} a year.' },
  faqs: [{ q: 'How long to set up?', a: 'An afternoon.' }],
  demo: { bill: '' },
};
const withContent = (fn) => { const c = JSON.parse(JSON.stringify(GOOD)); fn(c); return c; };
const check = (content, extra = {}) => checkPage({ route: '/faq', schema: SCHEMA, content, level: 'policy', ...extra });
const fields = (r) => r.errors.map((e) => `${e.rule}@${e.field}`);

describe('contentStrings', () => {
  test('lists every text and textarea value with its path', () => {
    assert.deepEqual(contentStrings(SCHEMA, GOOD).map((s) => s.path), ['hero.title', 'hero.sub', 'faqs[0].q', 'faqs[0].a', 'demo.bill']);
  });
});

describe('site-wide content policy', () => {
  test('ships the two sweeps pricing.test.js runs on every file', () => {
    assert.equal(SITEWIDE.length, 2);
  });

  test('a rupee figure other than the published price is refused', () => {
    const r = check(withContent((c) => { c.faqs[0].a = 'Plans from ₹999 a month.'; }));
    assert.deepEqual(fields(r), ['price_figure@content.faqs[0].a']);
    assert.match(r.errors[0].message, /^faqs\[0\]\.a states ₹999/);
  });

  test('the published price itself, and the token, are fine', () => {
    assert.deepEqual(check(withContent((c) => { c.faqs[0].a = 'From ₹6,500 a year.'; })).errors, []);
    assert.deepEqual(check(GOOD).errors, []);
  });

  test('a figure in an exempt field (a demo bill) is not a price we charge', () => {
    assert.deepEqual(check(withContent((c) => { c.demo.bill = 'Total ₹8,400. Cash or UPI?'; })).errors, []);
  });

  test('a claim that full pricing is published is refused', () => {
    const r = check(withContent((c) => { c.faqs[0].a = 'Every plan and every price is on the website.'; }));
    assert.deepEqual(fields(r), ['pricing_boast@content.faqs[0].a']);
  });

  test('page-specific rules run only for their own schema', () => {
    const noQuestionMarks = () => [{ rule: 'house_style', path: 'hero.title', message: 'breaks house style' }];
    assert.deepEqual(fields(check(GOOD, { policies: { fixture: [noQuestionMarks] } })), ['house_style@content.hero.title']);
    assert.deepEqual(check(GOOD, { policies: { other: [noQuestionMarks] } }).errors, []);
    assert.equal(checkContent({ schema: SCHEMA, content: GOOD, policies: {} }).length, 0);
  });

  test('a rupee figure in a comparison cell is caught too', () => {
    const S = { key: 'm', version: 1, tokens: [], fields: { cells: list({ item: cell() }) } };
    const r = checkPage({ route: '/pricing', schema: S, content: { cells: ['₹999', true] }, level: 'policy' });
    assert.deepEqual(r.errors.map((e) => `${e.rule}@${e.field}`), ['price_figure@content.cells[0]']);
  });
});

describe('checkPage', () => {
  test('an SEO-only page is checked on its SEO', () => {
    const r = checkPage({ route: '/faq', seo: { metaTitle: 'FAQ | RestroBomb' }, level: 'policy' });
    assert.deepEqual(fields(r), ['brand_repeated@metaTitle']);
  });

  test('completeness does not run SEO policy', () => {
    const r = checkPage({ route: '/faq', seo: { metaTitle: 'FAQ | RestroBomb' }, level: 'complete' });
    assert.deepEqual(r.errors, []);
  });

  test('content that is not finished fails completeness with content.<path> fields', () => {
    const r = checkPage({ route: '/faq', schema: SCHEMA, content: withContent((c) => { c.hero.title = ''; }), level: 'complete' });
    assert.deepEqual(r.errors, [{ rule: 'required', field: 'content.hero.title', message: 'hero.title is required' }]);
  });

  test('policy waits until the content is complete, so one mistake is not reported twice', () => {
    const r = check(withContent((c) => { c.hero.title = ''; c.faqs[0].a = 'From ₹999.'; }));
    assert.deepEqual(fields(r), ['required@content.hero.title']);
  });

  test('content with no schema cannot be checked, and says so', () => {
    const r = checkPage({ route: '/faq', schema: null, content: GOOD, level: 'policy' });
    assert.deepEqual(fields(r), ['no_schema@content']);
  });

  test('SEO warnings come through and never block', () => {
    const r = checkPage({ route: '/faq', seo: { metaTitle: 'x'.repeat(70) }, level: 'policy' });
    assert.deepEqual(r.errors, []);
    assert.equal(r.warnings[0].field, 'metaTitle');
  });

  test('contentViolation maps a validator error into the API shape', () => {
    assert.deepEqual(contentViolation({ rule: 'too_long', path: 'hero.title', message: 'is 90 characters; the limit is 80' }), {
      rule: 'too_long', field: 'content.hero.title', message: 'hero.title is 90 characters; the limit is 80',
    });
  });
});
