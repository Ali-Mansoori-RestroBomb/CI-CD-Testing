import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { searchNearbyCompetitors, buildCompetitorRadar } from './places.service.js';

describe('searchNearbyCompetitors', () => {
  it('returns null without an API key', async () => {
    const saved = process.env.GOOGLE_PLACES_API_KEY;
    delete process.env.GOOGLE_PLACES_API_KEY;
    assert.equal(await searchNearbyCompetitors(19.1, 72.8, { fetch: () => { throw new Error('no'); } }), null);
    if (saved) process.env.GOOGLE_PLACES_API_KEY = saved;
  });

  it('parses a mocked Nearby Search response', async () => {
    const saved = process.env.GOOGLE_PLACES_API_KEY;
    process.env.GOOGLE_PLACES_API_KEY = 'test-key';
    const fakeFetch = async () => ({ ok: true, json: async () => ({ places: [
      { displayName: { text: 'Cafe X' }, rating: 4.6, userRatingCount: 300, priceLevel: 'PRICE_LEVEL_MODERATE' },
      { displayName: { text: 'Y' }, rating: 4.5, userRatingCount: 120 },
    ] }) });
    const out = await searchNearbyCompetitors(19.1, 72.8, { fetch: fakeFetch });
    assert.equal(out.length, 2);
    assert.equal(out[0].name, 'Cafe X');
    assert.equal(out[0].count, 300);
    if (saved) process.env.GOOGLE_PLACES_API_KEY = saved; else delete process.env.GOOGLE_PLACES_API_KEY;
  });

  it('returns null on a non-ok response / fetch failure', async () => {
    const saved = process.env.GOOGLE_PLACES_API_KEY;
    process.env.GOOGLE_PLACES_API_KEY = 'test-key';
    assert.equal(await searchNearbyCompetitors(1, 1, { fetch: async () => ({ ok: false }) }), null);
    assert.equal(await searchNearbyCompetitors(1, 1, { fetch: async () => { throw new Error('down'); } }), null);
    if (saved) process.env.GOOGLE_PLACES_API_KEY = saved; else delete process.env.GOOGLE_PLACES_API_KEY;
  });
});

describe('buildCompetitorRadar', () => {
  const nearby = [
    { name: 'Cafe X', rating: 4.6, count: 300 },
    { name: 'Y', rating: 4.5, count: 120 },
    { name: 'Z', rating: 4.1, count: 90 },
    { name: 'Tiny', rating: 5.0, count: 4 },     // filtered: <20 reviews
    { name: 'My Cafe', rating: 4.9, count: 200 }, // filtered: self
  ];
  it('excludes self + low-count, sorts by rating, tops 3', () => {
    const { topNearby } = buildCompetitorRadar({ rating: 4.2, count: 100 }, nearby, 'My Cafe');
    assert.deepEqual(topNearby.map((c) => c.name), ['Cafe X', 'Y', 'Z']);
  });
  it('computes reviews-to-overtake the lowest competitor above you', () => {
    // you 4.2 (100). lowest above = Z 4.1? no — above means rating > 4.2 → Y 4.5 lowest.
    const { reviewsToOvertake } = buildCompetitorRadar({ rating: 4.2, count: 100 }, nearby, 'My Cafe');
    // x = ceil(100*(4.5-4.2)/(5-4.5)) = ceil(30/0.5) = 60
    assert.equal(reviewsToOvertake.competitor, 'Y');
    assert.equal(reviewsToOvertake.reviews, 60);
  });
  it('null when you already lead or have no reviews', () => {
    assert.equal(buildCompetitorRadar({ rating: 4.9, count: 100 }, nearby, 'My Cafe').reviewsToOvertake, null);
    assert.equal(buildCompetitorRadar({ rating: 4.2, count: 0 }, nearby, 'My Cafe').reviewsToOvertake, null);
  });
});
