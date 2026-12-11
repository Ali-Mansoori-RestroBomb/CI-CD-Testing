// The client's plan table must agree with the server's.
//
// The server enforces the gate; this file decides whether the screen exists at
// all. When they disagree, a store either pays for a feature whose screen it is
// never shown, or clicks one the API refuses — and neither leaves a trace in
// the logs, because both halves are behaving exactly as written.
//
// Byte-equality is not available here (unlike roleMatrix.js): the client copy
// carries labels, prices and grouping the server has no use for. So this
// compares what the two tables MEAN.

import { describe, it, expect } from 'vitest';
import * as client from '../plans.js';
import * as server from '../../../../server/src/config/plans.js';

const FEATURE_KEYS = Object.keys(server.PLAN_FEATURES.starter);
const TIERS = Object.keys(server.PLAN_FEATURES);
const TEMPLATES = Object.keys(server.SEGMENT_PLAN_TEMPLATES);

// What a store on this template actually ends up with: the tier, then the
// template's overrides on top — the same order getPlanFeatures applies them in.
const effective = (mod, templateKey) => {
  const tpl = mod.SEGMENT_PLAN_TEMPLATES[templateKey];
  return {
    ...(mod.PLAN_FEATURES[tpl.tier] || mod.PLAN_FEATURES.starter),
    ...(tpl.featureOverrides || {}),
  };
};
const granted = (features) => FEATURE_KEYS.filter((k) => features[k] === true).sort();

describe('plan table parity', () => {
  it('declares the same tiers on both sides', () => {
    expect(Object.keys(client.PLAN_FEATURES).sort()).toEqual(TIERS.slice().sort());
  });

  it.each(TIERS)('tier %s is key-for-key identical', (tier) => {
    expect(client.PLAN_FEATURES[tier]).toEqual(server.PLAN_FEATURES[tier]);
  });

  it.each(TIERS)('hasPlanFeature answers the same for every feature on %s', (tier) => {
    const restaurant = { plan: { tier } };
    const disagreed = FEATURE_KEYS.filter(
      (key) => client.hasPlanFeature(restaurant, key) !== server.hasPlanFeature(restaurant, key),
    );
    expect(disagreed).toEqual([]);
  });

  it('declares the same segment templates on both sides', () => {
    expect(Object.keys(client.SEGMENT_PLAN_TEMPLATES).sort()).toEqual(TEMPLATES.slice().sort());
  });

  it.each(TEMPLATES)('template %s grants the same features on both sides', (key) => {
    // The superadmin plan dialog pre-ticks from the client template and sends
    // only the DIFFERENCE from it, so a drifted template shows a tick for
    // something the store will not be given.
    expect(granted(effective(client, key))).toEqual(granted(effective(server, key)));
  });

  it('agrees about dead-hour offers on every paid tier', () => {
    // The regression this file was added for: pro and enterprise were granted
    // the feature by the server and had no entry at all on the client, so the
    // Offers panel and the Brain Offers tab were hidden from stores the API
    // was already serving.
    for (const tier of ['growth', 'pro', 'enterprise']) {
      const restaurant = { plan: { tier } };
      expect(client.hasPlanFeature(restaurant, 'deadHourOffers')).toBe(
        server.hasPlanFeature(restaurant, 'deadHourOffers'),
      );
    }
  });
});
