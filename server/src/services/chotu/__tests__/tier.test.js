import test from 'node:test';
import assert from 'node:assert/strict';
import Restaurant from '../../../models/Restaurant.js';
import { PLAN_FEATURES, SEGMENT_PLAN_TEMPLATES, getPlanFeatures } from '../../../config/plans.js';
import { chotuTier } from '../tier.js';

const mk = (tier, extra = {}) => ({
  flags: { chotuNotes: true },
  plan: { tier, isActive: true },
  ...extra,
});

test('the flag exists on Restaurant and defaults false', () => {
  assert.equal(Restaurant.schema.path('flags.chotuNotes').defaultValue, false);
});

test('B10: Chotu trial expiry date is defined in the Restaurant schema', () => {
  assert.ok(Restaurant.schema.path('plan.chotuTrialEndsAt'));

  const trialEnd = new Date('2026-12-16T00:00:00.000Z');
  const restaurant = new Restaurant({
    plan: {
      tier: 'starter',
      chotuTrialEndsAt: trialEnd,
    },
  });

  assert.equal(
    restaurant.plan.chotuTrialEndsAt.getTime(),
    trialEnd.getTime()
  );
});

test('chotuFull matches brainAsk on every plan tier', () => {
  for (const [k, f] of Object.entries(PLAN_FEATURES)) {
    assert.equal(f.chotuFull === true, f.brainAsk === true, k);
    assert.equal(typeof f.chotuFull, 'boolean', k);
  }
});

test('chotuFull matches brainAsk on every segment template', () => {
  for (const [k, t] of Object.entries(SEGMENT_PLAN_TEMPLATES)) {
    const f = getPlanFeatures({ plan: { tier: t.tier, featureOverrides: t.featureOverrides } });
    assert.equal(f.chotuFull === true, f.brainAsk === true, k);
  }
});

test('off when the flag is off', () => {
  assert.equal(chotuTier({ flags: {}, plan: { tier: 'growth', isActive: true } }), 'off');
});

test('light on starter', () => assert.equal(chotuTier(mk('starter')), 'light'));
test('full on growth', () => assert.equal(chotuTier(mk('growth')), 'full'));

test('light when the plan has lapsed', () => {
  const yesterday = new Date(Date.now() - 86400000);
  assert.equal(
    chotuTier({ flags: { chotuNotes: true }, plan: { tier: 'growth', isActive: true, currentPeriodEndsAt: yesterday } }),
    'light',
  );
  assert.equal(chotuTier({ flags: { chotuNotes: true }, plan: { tier: 'growth', isActive: false } }), 'light');
});

test('light when the owner opted out', () => {
  assert.equal(chotuTier(mk('growth', { settings: { smartFeatures: { chotuFull: false } } })), 'light');
});

const custom = (overrides, extra = {}) => ({
  flags: { chotuNotes: true },
  plan: { tier: 'custom', isActive: true, featureOverrides: overrides },
  ...extra,
});

test('full for a custom-tier store whose stored overrides predate chotuFull', () => {
  assert.equal(chotuTier(custom({ brainAsk: true })), 'full');
});
test('explicit chotuFull:false in overrides wins over brainAsk', () => {
  assert.equal(chotuTier(custom({ brainAsk: true, chotuFull: false })), 'light');
});
test('B10: explicit chotuFull:false remains Light during an active trial', () => {
  const restaurant = {
    ...custom({ brainAsk: true, chotuFull: false }),
    plan: {
      tier: 'custom',
      isActive: false,
      featureOverrides: {
        brainAsk: true,
        chotuFull: false,
      },
      chotuTrialEndsAt: new Date(signup.getTime() + 30 * DAY),
    },
  };

  assert.equal(
    chotuTier(restaurant, new Date(signup.getTime() + 15 * DAY)),
    'light',
  );
});
test('owner opt-out wins over the brainAsk fallback', () => {
  assert.equal(chotuTier(custom({ brainAsk: true }, { settings: { smartFeatures: { chotuFull: false } } })), 'light');
});
test('custom-tier store without brainAsk is light', () => {
  assert.equal(chotuTier(custom({})), 'light');
});
test('null restaurant is off', () => assert.equal(chotuTier(null), 'off'));
test('missing plan with flag on is light', () => {
  assert.equal(chotuTier({ flags: { chotuNotes: true } }), 'light');
});

const DAY = 24 * 60 * 60 * 1000;
const signup = new Date('2026-01-01T00:00:00.000Z');

test('B10: new Base signup gets Full Chotu during its first 30 days', () => {
  const restaurant = {
  ...mk('starter'),
  plan: {
    tier: 'starter',
    isActive: false,
    chotuTrialEndsAt: new Date(signup.getTime() + 30 * DAY),
  },
};
  assert.equal(chotuTier(restaurant, new Date(signup.getTime() + 15 * DAY)), 'full');
});

test('B10: Base signup returns to Light Chotu after 30 days', () => {
  const restaurant = {
  ...mk('starter'),
  plan: {
    tier: 'starter',
    isActive: false,
    chotuTrialEndsAt: new Date(signup.getTime() + 30 * DAY),
  },
};
  assert.equal(chotuTier(restaurant, new Date(signup.getTime() + 31 * DAY)), 'light');
});

test('B10: Growth remains Full Chotu after the trial period', () => {
  const restaurant = {
    ...mk('growth'),
    plan: {
      tier: 'growth',
      isActive: true,
      chotuTrialEndsAt: new Date(signup.getTime() + 30 * DAY),
    },
  };

  assert.equal(
    chotuTier(restaurant, new Date(signup.getTime() + 31 * DAY)),
    'full',
  );
});

test('B10: chotuNotes flag still disables Chotu during trial', () => {
  const restaurant = {
    ...mk('starter'),
    flags: { chotuNotes: false },
    plan: {
      tier: 'starter',
      isActive: false,
      chotuTrialEndsAt: new Date(signup.getTime() + 30 * DAY),
    },
  };
  assert.equal(chotuTier(restaurant, new Date(signup.getTime() + 15 * DAY)), 'off');
});
