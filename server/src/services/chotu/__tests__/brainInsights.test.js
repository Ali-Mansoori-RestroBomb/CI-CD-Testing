import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import brainInsightsSource, {
  normalizeBrainInsights,
  createBrainInsightsSource,
} from '../sources/brainInsights.js';

describe('Brain insight normalization', () => {
  it('converts supported Brain arrays into Chotu note specs', () => {
    const specs = normalizeBrainInsights({
      pulse: {
        highlights: ['Revenue improved'],
        actions: ['Review evening sales'],
      },
      inventory: {
        expiring: ['Milk expires today'],
        low_stock: ['Tomatoes running low'],
      },
      bottlenecks: {
        bottlenecks: ['Kitchen dispatch is delayed'],
      },
      complaints: {
        patterns: ['Customers report slow service'],
      },
      offers: {
        suggestions: ['Create a weekday offer'],
      },
      pricing: {
        pricing: ['Review the pasta price'],
      },
      forecast: {
        predictions: ['Tomorrow may be busy'],
      },
      staff: {
        insights: ['Review staff allocation'],
      },
    });

    assert.ok(specs.length >= 10);
    assert.ok(specs.every((spec) => spec.kind === 'morning'));
    assert.ok(specs.every((spec) => spec.role === 'owner'));
    assert.ok(specs.every((spec) => spec.body.length > 0));
    assert.ok(specs.every((spec) => spec.dedupeKey.startsWith('brain-')));
  });

  it('creates stable deduplication keys for repeated insights', () => {
    const input = {
      pulse: { highlights: ['Revenue improved'] },
    };

    const first = normalizeBrainInsights(input);
    const second = normalizeBrainInsights(input);

    assert.equal(first[0].dedupeKey, second[0].dedupeKey);
  });

  it('does not create notes from unavailable or empty responses', () => {
    assert.deepEqual(normalizeBrainInsights({}), []);
    assert.deepEqual(normalizeBrainInsights({
      pulse: null,
      inventory: null,
      prep: null,
    }), []);
  });

  it('assigns attention severity to critical inventory findings', () => {
    const specs = normalizeBrainInsights({
      inventory: { critical: 2 },
    });

    assert.equal(specs.length, 1);
    assert.equal(specs[0].severity, 'attention');
  });

  it('uses the morning slot and full tier', () => {
    assert.deepEqual(brainInsightsSource.slots, ['morning']);
    assert.equal(brainInsightsSource.minTier, 'full');
  });


  it('does not call Brain endpoints for features disabled by the subscription tier', async () => {
    const calls = [];

    const fakeBrain = {
      pulse: async () => { calls.push('pulse'); return { highlights: ['Sales improved'] }; },
      inventoryAlerts: async () => { calls.push('inventory'); return { low_stock: ['Milk low'] }; },
      getPrepPrediction: async () => { calls.push('prep'); return null; },
      bottlenecks: async () => { calls.push('bottlenecks'); return null; },
      menuDoctor: async () => { calls.push('menuDoctor'); return null; },
      offerSuggestions: async () => { calls.push('offers'); return null; },
      churnReport: async () => { calls.push('churn'); return null; },
      forecast: async () => { calls.push('forecast'); return null; },
      complaintPatterns: async () => { calls.push('complaints'); return null; },
      staffInsights: async () => { calls.push('staff'); return null; },
      pricingSuggestions: async () => { calls.push('pricing'); return null; },
    };

    const source = createBrainInsightsSource(fakeBrain);

    const specs = await source.collect({
      restaurant: {
        _id: 'restaurant-starter',
        plan: { tier: 'starter', isActive: true },
      },
      businessDay: '2026-11-23',
    });

    assert.deepEqual(calls, []);
    assert.deepEqual(specs, []);
  });

  it('respects owner opt-outs even when a feature is granted by an override', async () => {
    const calls = [];

    const fakeBrain = {
      pulse: async () => {
        calls.push('pulse');
        return { highlights: ['Sales improved'] };
      },
      inventoryAlerts: async () => {
        calls.push('inventory');
        return { low_stock: ['Milk running low'] };
      },
      getPrepPrediction: async () => null,
      bottlenecks: async () => null,
      menuDoctor: async () => null,
      offerSuggestions: async () => null,
      churnReport: async () => null,
      forecast: async () => null,
      complaintPatterns: async () => null,
      staffInsights: async () => null,
      pricingSuggestions: async () => null,
    };

    const source = createBrainInsightsSource(fakeBrain);

    const specs = await source.collect({
      restaurant: {
        _id: 'restaurant-opt-out',
        plan: {
          tier: 'starter',
          isActive: true,
          featureOverrides: {
            digest: true,
            inventory: true,
          },
        },
        settings: {
          smartFeatures: {
            digest: false,
          },
        },
      },
      businessDay: '2026-11-23',
    });

    assert.deepEqual(calls, ['inventory']);
    assert.equal(specs.length, 1);
    assert.equal(specs[0].facts.brainPanel, 'inventory');
    assert.equal(specs[0].body, 'Milk running low');
  });

});