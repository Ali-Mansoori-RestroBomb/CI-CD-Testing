// The pricing page's own rules, ported from website/lib/pricing.test.js.
// Each has a passing and a failing case.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  oneCellPerTier, noRowSameEverywhere, noPriceInMatrix, noEmoji, noUptime, asksWhyQuoted, PRICING_POLICIES,
} from './pricing.js';
import { POLICIES } from './index.js';

const segment = (rows, extra = {}) => ({
  key: 'cafe', label: 'Cafe', blurb: 'Counter-led.', tiers: ['Starter', 'Growth'],
  groups: [{ title: 'Money', rows }], note: '', ...extra,
});
const GOOD = {
  segments: [segment([{ label: 'Online payments', cells: [false, true] }, { label: 'Tables', cells: ['Up to 10', 'Unlimited'] }])],
  everyPlan: { items: ['Unlimited devices and unlimited staff logins'] },
  why: { items: [{ title: 'It is priced per outlet', line: 'Not per device.' }] },
  faqs: [{ q: 'Why is the full price not on this page?', a: 'Because it depends.' }],
};
const withSegment = (s) => ({ ...GOOD, segments: [s] });
const rules = (errors) => errors.map((e) => `${e.rule}@${e.path}`);

describe('pricing policy', () => {
  test('today\'s shape passes every rule', () => {
    for (const rule of PRICING_POLICIES) assert.deepEqual(rule(GOOD), [], rule.name);
    assert.equal(POLICIES.pricing, PRICING_POLICIES);
  });

  test('a row needs one cell per tier', () => {
    const bad = withSegment(segment([{ label: 'Online payments', cells: [false, true, true] }]));
    assert.deepEqual(rules(oneCellPerTier(bad)), ['tier_cells@segments[0].groups[0].rows[0].cells']);
  });

  test('a row the same in every tier is refused, unless it is ticked beside rows that vary', () => {
    const same = withSegment(segment([{ label: 'Split bills', cells: [false, false] }]));
    assert.deepEqual(rules(noRowSameEverywhere(same)), ['tier_row_same@segments[0].groups[0].rows[0]']);
    const floor = withSegment(segment([{ label: 'Live floor map', cells: [true, true] }, { label: 'Waitlist', cells: [false, true] }]));
    assert.deepEqual(noRowSameEverywhere(floor), []);
    const allTicked = withSegment(segment([{ label: 'Live floor map', cells: [true, true] }]));
    assert.deepEqual(rules(noRowSameEverywhere(allTicked)), ['tier_row_same@segments[0].groups[0].rows[0]']);
  });

  test('the comparison never carries a price or a billing period', () => {
    assert.deepEqual(rules(noPriceInMatrix(withSegment(segment([{ label: 'Tables', cells: ['₹500', 'Unlimited'] }])))), ['tier_price@segments[0].groups[0].rows[0].cells[0]']);
    assert.deepEqual(rules(noPriceInMatrix(withSegment(segment([{ label: 'Billed per month', cells: [false, true] }])))), ['tier_period@segments[0].groups[0].rows[0].label']);
    assert.deepEqual(rules(noPriceInMatrix(withSegment(segment([], { note: 'Enterprise is quoted a year at a time.', groups: [] })))), ['tier_period@segments[0].note']);
  });

  test('no emoji in the plan list, the reasons or the FAQ', () => {
    assert.deepEqual(rules(noEmoji({ ...GOOD, everyPlan: { items: ['📊 Analytics'] } })), ['emoji@everyPlan.items[0]']);
    assert.deepEqual(rules(noEmoji({ ...GOOD, faqs: [{ q: 'Why not? 🤔', a: 'x' }] })), ['emoji@faqs[0].q']);
  });

  test('no uptime or availability promise', () => {
    assert.deepEqual(rules(noUptime({ ...GOOD, why: { items: [{ title: 'Reliable', line: 'A 99.9% uptime SLA.' }] } })), ['uptime@why.items[0].line']);
  });

  test('the FAQ keeps the question the page invites', () => {
    assert.deepEqual(rules(asksWhyQuoted({ ...GOOD, faqs: [{ q: 'Is it per outlet?', a: 'Yes.' }] })), ['faq_why_quoted@faqs']);
  });
});
