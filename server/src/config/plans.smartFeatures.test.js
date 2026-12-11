// The owner's opt-out layer on top of plan features.
//
// Three layers now decide whether a feature is live, and they answer different
// questions: the TIER is what the store pays for, `plan.featureOverrides` is what
// we granted them by hand, and `settings.smartFeatures` is what the owner chose to
// switch off. The owner's layer can only ever SUBTRACT — a checkbox that grants a
// feature nobody paid for would be a billing hole, not a setting.
//
// The load-bearing property is the last describe block: a store with no
// smartFeatures map must resolve byte-identically to how it resolved before this
// existed. Every live store is in that state, so anything else is a silent
// estate-wide behaviour change on deploy.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_FEATURES, getPlanFeatures, hasPlanFeature } from './plans.js';

const TIERS = ['starter', 'growth', 'pro', 'enterprise', 'marketing'];

/** A store on `tier`, optionally with hand-granted overrides and owner opt-outs. */
const store = (tier, { overrides, smartFeatures } = {}) => ({
  plan: { tier, isActive: true, ...(overrides ? { featureOverrides: overrides } : {}) },
  ...(smartFeatures ? { settings: { smartFeatures } } : {}),
});

/** A feature the growth tier genuinely has, so the tests are not vacuous. */
const GROWTH_ON = Object.entries(PLAN_FEATURES.growth)
  .find(([k, v]) => v === true && k !== 'marketingKit')?.[0];

describe('the owner can switch a feature off', () => {
  test('a false opt-out disables a feature the tier includes', () => {
    assert.ok(GROWTH_ON, 'fixture: growth tier should have some feature on');
    assert.equal(hasPlanFeature(store('growth'), GROWTH_ON), true);
    assert.equal(
      hasPlanFeature(store('growth', { smartFeatures: { [GROWTH_ON]: false } }), GROWTH_ON),
      false
    );
  });

  test('switching one feature off leaves every other feature alone', () => {
    const before = getPlanFeatures(store('growth'));
    const after = getPlanFeatures(store('growth', { smartFeatures: { [GROWTH_ON]: false } }));
    for (const key of Object.keys(before)) {
      if (key === GROWTH_ON) continue;
      assert.deepEqual(after[key], before[key], `${key} changed as a side effect`);
    }
  });

  test('it also switches off a feature that was granted by hand', () => {
    // Support granted it, the owner does not want it. The owner's choice is the
    // more recent and more specific one.
    const granted = store('starter', {
      overrides: { digest: true },
      smartFeatures: { digest: false },
    });
    assert.equal(hasPlanFeature(granted, 'digest'), false);
  });
});

describe('the owner can never grant themselves a feature', () => {
  test('a true opt-out does NOT enable a feature the tier lacks', () => {
    const off = Object.entries(PLAN_FEATURES.starter).find(([, v]) => v === false)?.[0];
    assert.ok(off, 'fixture: starter should lack some feature');
    assert.equal(hasPlanFeature(store('starter', { smartFeatures: { [off]: true } }), off), false);
  });

  test('a true opt-out cannot revive a feature support explicitly revoked', () => {
    const revoked = store('pro', {
      overrides: { digest: false },
      smartFeatures: { digest: true },
    });
    assert.equal(hasPlanFeature(revoked, 'digest'), false);
  });

  test('numeric limits are not settable by the owner', () => {
    // tableLimit/orderLimit are commercial quantities, not switches.
    const s = store('starter', { smartFeatures: { tableLimit: 9999, orderLimit: 9999 } });
    assert.equal(getPlanFeatures(s).tableLimit, PLAN_FEATURES.starter.tableLimit);
    assert.equal(getPlanFeatures(s).orderLimit, PLAN_FEATURES.starter.orderLimit);
  });

  test('an unknown key is ignored rather than added', () => {
    const s = store('growth', { smartFeatures: { totallyMadeUp: false } });
    assert.equal('totallyMadeUp' in getPlanFeatures(s), false);
  });
});

describe('junk in the map cannot break resolution', () => {
  for (const junk of [null, 'nope', 42, [], true]) {
    test(`smartFeatures = ${JSON.stringify(junk)} resolves as if absent`, () => {
      assert.deepEqual(
        getPlanFeatures({ plan: { tier: 'growth' }, settings: { smartFeatures: junk } }),
        getPlanFeatures(store('growth'))
      );
    });
  }

  test('a non-boolean value for a real key is ignored', () => {
    // Only an explicit `false` switches something off; 'false', 0 and null do not.
    for (const val of ['false', 0, null, undefined]) {
      assert.equal(
        hasPlanFeature(store('growth', { smartFeatures: { [GROWTH_ON]: val } }), GROWTH_ON),
        true,
        `${JSON.stringify(val)} should not disable a feature`
      );
    }
  });
});

describe('a store without the map is untouched — every live store today', () => {
  for (const tier of TIERS) {
    test(`${tier} resolves identically with no smartFeatures map`, () => {
      assert.deepEqual(getPlanFeatures(store(tier)), { ...PLAN_FEATURES[tier] });
    });
  }

  test('an empty map changes nothing either', () => {
    for (const tier of TIERS) {
      assert.deepEqual(getPlanFeatures(store(tier, { smartFeatures: {} })), { ...PLAN_FEATURES[tier] });
    }
  });

  test('hand-granted overrides still apply when no owner map exists', () => {
    assert.equal(hasPlanFeature(store('starter', { overrides: { digest: true } }), 'digest'), true);
  });
});

describe('the client applies the opt-out layer identically', () => {
  // client/src/config/plans.js is a hand-kept mirror, and a drift does not throw —
  // the dashboard shows a feature as live, the API refuses it, and to the owner it
  // reads as "the checkbox does nothing".
  //
  // This compares the DELTA each side's resolver produces, not the absolute
  // result: the two base PLAN_FEATURES tables have already drifted (the client is
  // missing deadHourOffers on pro/enterprise and orderLimit on the paid tiers),
  // which is a real but separate bug. Comparing deltas tests the layering logic —
  // the thing this change is responsible for — without being hostage to that.
  const delta = (resolve, tier, extras) => {
    const before = resolve(store(tier));
    const after = resolve(store(tier, extras));
    const out = {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) out[key] = after[key];
    }
    return out;
  };

  const CASES = [
    ['owner opt-out', 'growth', { smartFeatures: { digest: false } }],
    ['granted then opted out', 'starter', { overrides: { digest: true }, smartFeatures: { digest: false } }],
    ['revoked, owner tries to revive', 'pro', { overrides: { digest: false }, smartFeatures: { digest: true } }],
    ['owner cannot self-grant', 'starter', { smartFeatures: { brainAsk: true } }],
    ['junk map', 'growth', { smartFeatures: 'nope' }],
    ['limits are not switches', 'starter', { smartFeatures: { tableLimit: 9999 } }],
  ];

  for (const [label, tier, extras] of CASES) {
    test(label, async () => {
      const client = await import('../../../client/src/config/plans.js');
      assert.deepEqual(
        delta(client.getPlanFeatures, tier, extras),
        delta(getPlanFeatures, tier, extras),
        'client and server disagree about what the owner just changed'
      );
    });
  }

  test('an opt-out has the same effect on every tier', async () => {
    const client = await import('../../../client/src/config/plans.js');
    for (const tier of TIERS) {
      const extras = { smartFeatures: { digest: false } };
      assert.deepEqual(delta(client.getPlanFeatures, tier, extras), delta(getPlanFeatures, tier, extras), `${tier} drifted`);
    }
  });
});
