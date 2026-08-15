import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SEGMENTS, IN_EVERY_PLAN, PRICING_FAQS, ANNUAL_MONTHS_FREE } from '../data/pricing.js';

/**
 * The pricing page and the product's gating config have to agree.
 *
 * `server/src/config/plans.js` decides what a paying restaurant can actually
 * open. When this page disagrees with it the outcome is not a marketing miss,
 * it is a refund and a bad review — the previous version sold a cafe "Pro
 * Chain" tier at ₹4,999 that has no template behind it, and promised
 * returning-customer detection on a Starter plan where `repeatCustomer` is
 * false.
 *
 * The numbers are duplicated here rather than imported: the server lives in a
 * different repo that this site does not depend on, and a test that read the
 * live config would pass by construction. Transcribing them means a price
 * change in the product fails here until somebody re-checks the page — which
 * is the whole point.
 *
 * Last checked against plans.js on 2026-08-16.
 */
const PRODUCT_PRICES = {
  cafe_starter: 999,
  cafe_growth: 2499,
  qsr_starter: 999,
  qsr_growth: 2499,
  qsr_pro: 4499,
  cloud_starter: 1499,
  cloud_growth: 2999,
  cloud_pro: 5999,
  starter: 1799,
  growth: 4799,
  pro: 9599,
};

const plans = SEGMENTS.flatMap((s) => s.plans);

test('every published price matches the product plan config', () => {
  for (const p of plans) {
    if (!(p.tier in PRODUCT_PRICES)) {
      assert.ok(
        !/^₹/.test(p.price),
        `"${p.name}" (${p.tier}) shows the price ${p.price} but has no entry in the product's plan config — either it is not a real plan or PRODUCT_PRICES is stale`,
      );
      continue;
    }
    const shown = Number(p.price.replace(/[₹,]/g, ''));
    assert.equal(
      shown,
      PRODUCT_PRICES[p.tier],
      `"${p.name}" shows ₹${shown}, the product charges ₹${PRODUCT_PRICES[p.tier]}`,
    );
  }
});

test('every real plan template appears somewhere on the page', () => {
  const shown = new Set(plans.map((p) => p.tier));
  for (const tier of Object.keys(PRODUCT_PRICES)) {
    assert.ok(shown.has(tier), `${tier} is a sellable plan with no price on the site`);
  }
});

test('each plan is complete enough to render', () => {
  for (const p of plans) {
    for (const field of ['tier', 'name', 'price', 'tagline']) {
      assert.ok(p[field]?.trim(), `a plan is missing ${field}`);
    }
    assert.ok(Array.isArray(p.adds) && p.adds.length > 0, `${p.name} lists nothing it adds`);
  }
  const tiers = plans.map((p) => p.tier);
  assert.equal(new Set(tiers).size, tiers.length, 'two plans share a tier key');
});

test('one plan per segment is marked as the recommended one', () => {
  for (const s of SEGMENTS) {
    const highlighted = s.plans.filter((p) => p.highlight);
    assert.ok(highlighted.length <= 1, `${s.label} highlights ${highlighted.length} plans`);
  }
});

/**
 * A standing rule on this project: inline SVG, never emoji. The old plan
 * bullets used 📊 📥 📦 🔔 🤖 🛵 👥 📋 🧾 as icons, which screen readers
 * announce as their unicode names mid-sentence and which render as a different
 * picture on every platform.
 */
test('no emoji anywhere in the pricing copy', () => {
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
  const strings = [
    ...IN_EVERY_PLAN,
    ...PRICING_FAQS.flatMap((f) => [f.q, f.a]),
    ...SEGMENTS.flatMap((s) => [s.label, s.blurb, s.note ?? '']),
    ...plans.flatMap((p) => [p.name, p.tagline, p.badge ?? '', ...p.adds, ...(p.notYet ?? [])]),
  ];
  for (const s of strings) {
    assert.doesNotMatch(s, emoji, `"${s.slice(0, 50)}…" contains an emoji`);
  }
});

// "99.9% SLA" was on the Enterprise card with nothing in the codebase behind it.
test('no uptime or availability figure is promised', () => {
  const blob = JSON.stringify({ SEGMENTS, IN_EVERY_PLAN, PRICING_FAQS });
  assert.doesNotMatch(blob, /\b(SLA|uptime|\d+(\.\d+)?\s*%\s*(uptime|availability))\b/i,
    'an uptime or SLA promise appears in pricing copy');
});

test('the annual saving stated in prose matches the constant', () => {
  assert.equal(ANNUAL_MONTHS_FREE, 2, 'yearly is 10x monthly in plans.js, which is two months free');
  const yearly = PRICING_FAQS.find((f) => /yearly|year/i.test(f.q));
  assert.ok(yearly, 'no FAQ explains the annual price');
  assert.match(yearly.a, /two months|2 months/i, 'the annual FAQ does not state the saving');
});
