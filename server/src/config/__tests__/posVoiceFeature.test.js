// server/src/config/__tests__/posVoiceFeature.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_FEATURES, hasPlanFeature, SEGMENT_PLAN_TEMPLATES } from '../plans.js';

test('posVoice is a known key, default OFF on the base tier', () => {
  assert.equal(PLAN_FEATURES.starter.posVoice, false);
});

test('a plain starter restaurant does NOT have posVoice', () => {
  assert.equal(hasPlanFeature({ plan: { tier: 'starter' } }, 'posVoice'), false);
});

// posVoice is only honoured as an override because it now exists in the base ALL_FALSE
// (getPlanFeatures ignores override keys absent from the base tier).
test('posVoice enables via a Pro-grade featureOverride', () => {
  assert.equal(hasPlanFeature({ plan: { tier: 'custom', featureOverrides: { posVoice: true } } }, 'posVoice'), true);
});

test('cafe_growth and qsr_pro segment templates enable posVoice', () => {
  assert.equal(SEGMENT_PLAN_TEMPLATES.cafe_growth.featureOverrides.posVoice, true);
  assert.equal(SEGMENT_PLAN_TEMPLATES.qsr_pro.featureOverrides.posVoice, true);
});
