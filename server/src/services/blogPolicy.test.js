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

describe('validateForPublish — SEO fields', () => {
  const base = {
    slug: 'how-to-reduce-wrong-orders', title: 'How to Reduce Wrong Orders',
    metaTitle: 'How to Reduce Wrong Orders', metaDescription: 'Wrong orders cost money.',
    body: 'Words.', category: 'Operations', date: '2026-03-10', relatedSlugs: [],
  };
  const rulesOf = async (post) => (await validateForPublish(post)).violations.map((v) => `${v.rule}:${v.field}`);

  test('blank SEO fields add no violations', async () => {
    assert.deepEqual(await rulesOf(base), []);
  });

  test('an off-domain canonical blocks publishing', async () => {
    assert.deepEqual(await rulesOf({ ...base, canonical: 'https://medium.com/x' }), ['canonical_off_domain:canonical']);
  });

  test('a social title repeating the brand blocks publishing', async () => {
    assert.deepEqual(await rulesOf({ ...base, ogTitle: 'Wrong orders | RestroBomb' }), ['brand_repeated:ogTitle']);
  });

  test('a non-https social image blocks publishing', async () => {
    assert.deepEqual(await rulesOf({ ...base, ogImage: 'http://cdn.example/x.png' }), ['og_image_not_https:ogImage']);
  });

  test('metaTitle is still checked once, by the existing rule', async () => {
    assert.deepEqual(await rulesOf({ ...base, metaTitle: 'Beat Petpooja' }), ['competitor_named:metaTitle']);
  });

  // The build resolves tokens in every post SEO field (website/lib/seo/meta.js
  // postMetadata) and fails on one it cannot fill, so publish must refuse it.
  test('an unknown token, or {competitorName} off a /vs/ page, in metaTitle or metaDescription blocks publishing', async () => {
    assert.deepEqual(await rulesOf({ ...base, metaTitle: 'Wrong orders {nope}' }), ['bad_token:metaTitle']);
    assert.deepEqual(await rulesOf({ ...base, metaTitle: 'Us vs {competitorName}' }), ['bad_token:metaTitle']);
    assert.deepEqual(await rulesOf({ ...base, metaDescription: 'Costs {cost}.' }), ['bad_token:metaDescription']);
  });

  test('known tokens pass in every post SEO text field', async () => {
    assert.deepEqual(await rulesOf({ ...base, metaTitle: 'From {priceFrom}', metaDescription: '{priceLine}', ogTitle: '{outletsLive} outlets', ogDescription: '{pricePeriod}' }), []);
  });

  test('a bad token in a social field is still reported once, under that field', async () => {
    assert.deepEqual(await rulesOf({ ...base, ogTitle: 'From {competitorName}' }), ['bad_token:ogTitle']);
  });
});

describe('validateForPublish', () => {
  test('a clean post publishes', async () => {
    const result = await validateForPublish(cleanPost(), { publishedSlugs: [] });
    assert.equal(result.ok, true);
    assert.deepEqual(result.violations, []);
  });

  test('a competitor name in the title blocks publish', async () => {
    for (const vendor of ['Petpooja', 'DotPe', 'POSist', 'Posist', 'Torqus']) {
      const result = await validateForPublish(cleanPost({ title: `RestroBomb vs ${vendor}` }));
      assert.equal(result.ok, false, `${vendor} should have been caught`);
      assert.ok(rules(result).includes('competitor_named'));
    }
  });

  test('a competitor name in metaTitle or metaDescription blocks publish', async () => {
    assert.equal((await validateForPublish(cleanPost({ metaTitle: 'Better than Petpooja' }))).ok, false);
    assert.equal((await validateForPublish(cleanPost({ metaDescription: 'Unlike DotPe, we…' }))).ok, false);
  });

  test('a competitor name in the BODY does not block publish', async () => {
    // The rule has always been about titles and metadata — what shows up in a
    // search result. Prose can discuss the market.
    const result = await validateForPublish(cleanPost({ body: 'Some people use Petpooja.' }));
    assert.equal(result.ok, true);
  });

  test('a metaTitle repeating the brand blocks publish', async () => {
    const result = await validateForPublish(cleanPost({ metaTitle: 'QR Ordering Guide | RestroBomb' }));
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('brand_repeated'));
  });

  test('a related link to an unpublished post blocks publish', async () => {
    const result = await validateForPublish(
      cleanPost({ relatedSlugs: ['qr-code-ordering-guide', 'mumbai-cafe-technology'] }),
      { publishedSlugs: ['qr-code-ordering-guide'] }
    );
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('related_unpublished'));
    assert.match(result.violations.find((v) => v.rule === 'related_unpublished').message, /mumbai-cafe-technology/);
  });

  test('a held post cannot publish, whatever else is true of it', async () => {
    const result = await validateForPublish(
      cleanPost({ policyHold: { held: true, reason: 'invents customer reviews' } })
    );
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('policy_hold'));
    assert.match(result.violations.find((v) => v.rule === 'policy_hold').message, /invents customer reviews/);
  });

  test('missing required fields block publish', async () => {
    const result = await validateForPublish(cleanPost({ metaDescription: '', body: '   ' }));
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('missing_field'));
  });

  test('an unknown category blocks publish', async () => {
    const result = await validateForPublish(cleanPost({ category: 'Musings' }));
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('bad_category'));
  });

  // Addendum §7(d): this used to be caught only by lib/pricing.test.js
  // scanning posts.jsx as source text. Once content lives in MongoDB, that
  // scan sees nothing — the rule has to run where a post actually goes live.
  test('a body claiming full pricing is published on the site blocks publish', async () => {
    const result = await validateForPublish(cleanPost({
      body: 'Unlike other tools, our price is on the website, no calls needed.',
    }));
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('pricing_boast'));
  });

  test('ordinary prose that mentions price without boasting does not block publish', async () => {
    const result = await validateForPublish(cleanPost({
      body: 'Our price varies depending on your menu size and the add-ons you pick.',
    }));
    assert.equal(result.ok, true);
  });

  test('every violation is reported at once, not one at a time', async () => {
    // An editor fixing one problem only to find another is a bad afternoon.
    const result = await validateForPublish(cleanPost({
      title: 'Beating Petpooja',
      metaTitle: 'Beating Petpooja | RestroBomb',
      category: 'Musings',
    }));
    assert.ok(result.violations.length >= 3);
  });

  // ── Final review I2: the server refuses what the build would refuse ────
  // Before this, one pasted <iframe> or one bare "<" published with no 422,
  // and then every later site build failed until someone unpublished it.
  test('an <iframe> in the body blocks publish', async () => {
    const result = await validateForPublish(cleanPost({
      body: 'Watch the demo:\n\n<iframe src="https://www.youtube.com/embed/abc"></iframe>',
    }));
    assert.equal(result.ok, false);
    const v = result.violations.find((x) => x.rule === 'unsafe_markup');
    assert.ok(v, `expected unsafe_markup, got ${rules(result).join(', ')}`);
    assert.equal(v.field, 'body');
    assert.match(v.message, /iframe/);
  });

  test('every unsafe tag the website refuses, plus <base>/<meta>/<style>/<link>, blocks publish', async () => {
    for (const body of [
      '<script>alert(1)</script>',
      'a <script{...{}} src="https://evil.example/x.js" /> b',
      '<object data="x"></object>',
      '<embed src="x" />',
      '<base href="https://evil.example/" />',
      '<meta httpEquiv="refresh" content="0;url=https://evil.example" />',
      '<style>{"body{display:none}"}</style>',
      '<link rel="stylesheet" href="https://evil.example/x.css" />',
      '<img src="x" onerror="alert(1)" />',
      '[click](javascript:alert(1))',
    ]) {
      const result = await validateForPublish(cleanPost({ body }));
      assert.ok(rules(result).includes('unsafe_markup'), `not refused: ${body}`);
    }
  });

  test('an unescaped "<" in prose blocks publish as invalid MDX, with a line number and a fix', async () => {
    // "<5" — a "<" straight before a character that cannot start a tag name.
    // (With a space after it, "orders < 5 minutes", MDX 3 reads the "<" as
    // text; both this compiler and the website's accept that form.)
    const result = await validateForPublish(cleanPost({ body: '## Speed\n\nMost kitchens turn orders <5 minutes.' }));
    assert.equal(result.ok, false);
    const v = result.violations.find((x) => x.rule === 'mdx_invalid');
    assert.ok(v, `expected mdx_invalid, got ${rules(result).join(', ')}`);
    assert.equal(v.field, 'body');
    assert.match(v.message, /line 3/);
    assert.match(v.message, /\\</, 'the message tells the editor how to escape it');
  });

  test('an unbalanced "{" blocks publish as invalid MDX', async () => {
    const result = await validateForPublish(cleanPost({ body: 'Costs run {roughly 5% of revenue.' }));
    assert.ok(rules(result).includes('mdx_invalid'));
  });

  test('an ordinary Markdown body passes', async () => {
    const result = await validateForPublish(cleanPost({
      body: '## Why orders go wrong\n\nSome **bold** words, a [link](/features/qr-ordering), and:\n\n- one\n- two\n\n> A quote.\n\n<Callout>Use the palette.</Callout>',
    }));
    assert.deepEqual(result.violations, []);
  });

  test('a GFM table passes', async () => {
    const result = await validateForPublish(cleanPost({
      body: 'Compare:\n\n| Plan | Price |\n| --- | --- |\n| Starter | ₹999 |\n| Growth | ₹1,999 |\n',
    }));
    assert.deepEqual(result.violations, []);
  });

  test('an escaped "\\<" and prose that merely names a tag both pass', async () => {
    const result = await validateForPublish(cleanPost({
      body: 'Most kitchens turn orders \\< 5 minutes. The script the kitchen follows matters.',
    }));
    assert.deepEqual(result.violations, []);
  });

  test('the exported constants are the ones the spec names', async () => {
    assert.deepEqual(BLOG_CATEGORIES, ['Operations', 'Technology', 'Growth', 'Industry']);
    assert.match('Petpooja', COMPETITOR_PATTERN);
    assert.doesNotMatch('posistively', COMPETITOR_PATTERN);
  });
});
