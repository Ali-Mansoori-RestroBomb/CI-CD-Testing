import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  trigramSimilarity,
  pickSeed,
  buildReviewPrompt,
  generateReviewVariants,
} from './marketingReview.service.js';

function fakeClaude(responses) {
  let i = 0;
  return {
    messages: {
      create: async () => ({ content: [{ type: 'text', text: responses[Math.min(i++, responses.length - 1)] }] }),
    },
  };
}

describe('marketingReview.service', () => {
  test('trigramSimilarity: identical ≈ 1, unrelated ≈ 0', () => {
    assert.ok(trigramSimilarity('great food yaar', 'great food yaar') > 0.99);
    assert.ok(trigramSimilarity('amazing ambience and momos', 'terrible parking experience') < 0.2);
  });

  test('pickSeed respects forced language and returns full shape', () => {
    const seed = pickSeed(() => 0.5, 'hinglish');
    assert.equal(seed.language.label, 'hinglish');
    assert.ok(seed.tone);
    assert.ok(seed.length.hint);
    assert.equal(typeof seed.emoji, 'boolean');
  });

  test('prompt contains restaurant, aspects, dishes, negative openings, and the no-SEO rule', () => {
    const prompt = buildReviewPrompt({
      restaurantName: 'K-Town Cafe',
      area: 'Malad',
      aspects: ['food', 'service'],
      dishNames: ['Paneer Momos'],
      freeText: '',
      seed: pickSeed(() => 0.5, 'english'),
      recentOpenings: ['Amazing food and'],
    });
    assert.match(prompt, /K-Town Cafe/);
    assert.match(prompt, /Paneer Momos/);
    assert.match(prompt, /Amazing food and/);
    assert.match(prompt, /NEVER write SEO phrases/i);
    assert.doesNotMatch(prompt, /best .* in Malad/i);
  });

  test('prompt includes real-review style anchors when provided', () => {
    const prompt = buildReviewPrompt({
      restaurantName: 'K-Town Cafe',
      area: '',
      aspects: ['food'],
      dishNames: [],
      freeText: '',
      seed: pickSeed(() => 0.5, 'english'),
      recentOpenings: [],
      styleAnchors: ['Chai yahan ki best hai, must try bun maska.'],
    });
    assert.match(prompt, /Chai yahan ki best hai/);
    assert.match(prompt, /do NOT copy their phrases/);
  });

  test('generateReviewVariants returns 2 variants from the fake client', async () => {
    const claude = fakeClaude(['Momos ekdum mast the, service bhi fast!', 'Really enjoyed the momos, quick friendly service.']);
    const variants = await generateReviewVariants(
      { restaurantName: 'K-Town Cafe', area: 'Malad', aspects: ['food'], dishNames: ['Paneer Momos'], freeText: '', recentTexts: [] },
      { claude, rng: () => 0.5 }
    );
    assert.equal(variants.length, 2);
    assert.equal(variants[0], 'Momos ekdum mast the, service bhi fast!');
  });

  test('similarity gate: regenerates when first output collides with recentTexts', async () => {
    const dup = 'Amazing food and great ambience, loved it totally!';
    const fresh = 'Chai break sorted — adrak wali chai is spot on.';
    const claude = fakeClaude([dup, fresh, 'Nice place, good quick service and tasty food overall.']);
    const variants = await generateReviewVariants(
      { restaurantName: 'K-Town Cafe', area: '', aspects: ['food'], dishNames: [], freeText: '', recentTexts: [dup] },
      { claude, rng: () => 0.5 }
    );
    assert.notEqual(variants[0], dup);
  });
});
