// These rules used to live in website/lib/blog.test.js, where they worked by
// parsing posts.jsx as source text. Content is moving to a database, so the
// rules move with it — to the moment a post tries to publish, which is the
// moment they can still be acted on.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { validateForPublish, COMPETITOR_PATTERN, BLOG_CATEGORIES } from './blogPolicy.js';

/** A post that violates nothing, to vary one field at a time against. */
function cleanPost(overrides = {}) {
  return {
    slug: 'how-to-reduce-wrong-orders',
    title: 'How to Reduce Wrong Orders in Your Restaurant',
    metaTitle: 'How to Reduce Wrong Orders in Your Restaurant: 7 Proven Methods',
    metaDescription: 'Wrong orders cost Indian restaurants 8-12% of revenue.',
    body: '# Heading\n\nSome words.',
    category: 'Operations',
    date: '2026-03-10',
    relatedSlugs: [],
    policyHold: { held: false, reason: '' },
    ...overrides,
  };
}

function rules(result) {
  return result.violations.map((v) => v.rule).sort();
}

describe('validateForPublish', () => {
  test('a clean post publishes', () => {
    const result = validateForPublish(cleanPost(), { publishedSlugs: [] });
    assert.equal(result.ok, true);
    assert.deepEqual(result.violations, []);
  });

  test('a competitor name in the title blocks publish', () => {
    for (const vendor of ['Petpooja', 'DotPe', 'POSist', 'Posist', 'Torqus']) {
      const result = validateForPublish(cleanPost({ title: `RestroBomb vs ${vendor}` }));
      assert.equal(result.ok, false, `${vendor} should have been caught`);
      assert.ok(rules(result).includes('competitor_named'));
    }
  });

  test('a competitor name in metaTitle or metaDescription blocks publish', () => {
    assert.equal(validateForPublish(cleanPost({ metaTitle: 'Better than Petpooja' })).ok, false);
    assert.equal(validateForPublish(cleanPost({ metaDescription: 'Unlike DotPe, we…' })).ok, false);
  });

  test('a competitor name in the BODY does not block publish', () => {
    // The rule has always been about titles and metadata — what shows up in a
    // search result. Prose can discuss the market.
    const result = validateForPublish(cleanPost({ body: 'Some people use Petpooja.' }));
    assert.equal(result.ok, true);
  });

  test('a metaTitle repeating the brand blocks publish', () => {
    const result = validateForPublish(cleanPost({ metaTitle: 'QR Ordering Guide | RestroBomb' }));
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('brand_repeated'));
  });

  test('a related link to an unpublished post blocks publish', () => {
    const result = validateForPublish(
      cleanPost({ relatedSlugs: ['qr-code-ordering-guide', 'mumbai-cafe-technology'] }),
      { publishedSlugs: ['qr-code-ordering-guide'] }
    );
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('related_unpublished'));
    assert.match(result.violations.find((v) => v.rule === 'related_unpublished').message, /mumbai-cafe-technology/);
  });

  test('a held post cannot publish, whatever else is true of it', () => {
    const result = validateForPublish(
      cleanPost({ policyHold: { held: true, reason: 'invents customer reviews' } })
    );
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('policy_hold'));
    assert.match(result.violations.find((v) => v.rule === 'policy_hold').message, /invents customer reviews/);
  });

  test('missing required fields block publish', () => {
    const result = validateForPublish(cleanPost({ metaDescription: '', body: '   ' }));
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('missing_field'));
  });

  test('an unknown category blocks publish', () => {
    const result = validateForPublish(cleanPost({ category: 'Musings' }));
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('bad_category'));
  });

  // Addendum §7(d): this used to be caught only by lib/pricing.test.js
  // scanning posts.jsx as source text. Once content lives in MongoDB, that
  // scan sees nothing — the rule has to run where a post actually goes live.
  test('a body claiming full pricing is published on the site blocks publish', () => {
    const result = validateForPublish(cleanPost({
      body: 'Unlike other tools, our price is on the website, no calls needed.',
    }));
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('pricing_boast'));
  });

  test('ordinary prose that mentions price without boasting does not block publish', () => {
    const result = validateForPublish(cleanPost({
      body: 'Our price varies depending on your menu size and the add-ons you pick.',
    }));
    assert.equal(result.ok, true);
  });

  test('every violation is reported at once, not one at a time', () => {
    // An editor fixing one problem only to find another is a bad afternoon.
    const result = validateForPublish(cleanPost({
      title: 'Beating Petpooja',
      metaTitle: 'Beating Petpooja | RestroBomb',
      category: 'Musings',
    }));
    assert.ok(result.violations.length >= 3);
  });

  test('the exported constants are the ones the spec names', () => {
    assert.deepEqual(BLOG_CATEGORIES, ['Operations', 'Technology', 'Growth', 'Industry']);
    assert.match('Petpooja', COMPETITOR_PATTERN);
    assert.doesNotMatch('posistively', COMPETITOR_PATTERN);
  });
});
