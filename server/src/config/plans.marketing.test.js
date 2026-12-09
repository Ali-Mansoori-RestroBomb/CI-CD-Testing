import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_FEATURES, getPlanFeatures, hasPlanFeature, PLAN_PRICES_INR } from './plans.js';

describe('marketing tier', () => {
  test('marketing tier exists and has ONLY marketingKit enabled', () => {
    const m = PLAN_FEATURES.marketing;
    assert.ok(m, 'marketing tier missing');
    assert.equal(m.marketingKit, true);
    assert.equal(m.tableLimit, 0);
    // every other boolean feature must be false
    for (const [key, val] of Object.entries(m)) {
      if (key === 'marketingKit' || key === 'tableLimit' || key === 'orderLimit') continue;
      assert.equal(val, false, `${key} should be false on marketing tier`);
    }
  });

  test('marketingKit is bundled into all paid tiers', () => {
    for (const tier of ['starter', 'growth', 'pro', 'enterprise']) {
      assert.equal(PLAN_FEATURES[tier].marketingKit, true, `${tier} should include marketingKit`);
    }
  });

  test('hasPlanFeature works for a marketing-tier restaurant', () => {
    const restaurant = { plan: { tier: 'marketing' } };
    assert.equal(hasPlanFeature(restaurant, 'marketingKit'), true);
    assert.equal(hasPlanFeature(restaurant, 'fastPos'), false);
  });

  test('marketingKit is overridable via featureOverrides (whitelist check)', () => {
    const restaurant = { plan: { tier: 'custom', featureOverrides: { marketingKit: true } } };
    assert.equal(getPlanFeatures(restaurant).marketingKit, true);
  });

  test('marketing yearly price present', () => {
    assert.equal(PLAN_PRICES_INR.marketing.yearly, 1500);
  });
});
