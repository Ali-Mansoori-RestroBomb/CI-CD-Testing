import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SEO_FIELDS, emptySeo, normalizeSeo, checkSeo } from './seoRules.js';

const rules = (list) => list.map((v) => `${v.rule}:${v.field}`);

describe('normalizeSeo', () => {
  test('keeps only SEO fields, trims strings, fills blanks', () => {
    const { seo, errors } = normalizeSeo({ metaTitle: '  Hi  ', junk: 'x', noindex: true });
    assert.deepEqual(errors, []);
    assert.deepEqual(Object.keys(seo).sort(), [...SEO_FIELDS].sort());
    assert.equal(seo.metaTitle, 'Hi');
    assert.equal(seo.canonical, '');
    assert.equal(seo.noindex, true);
  });

  test('wrong types are shape errors', () => {
    const { errors } = normalizeSeo({ metaTitle: 5, noindex: 'yes' });
    assert.deepEqual(rules(errors).sort(), ['bad_type:metaTitle', 'bad_type:noindex']);
  });

  test('absurd lengths are shape errors, not warnings', () => {
    const { errors } = normalizeSeo({ metaDescription: 'x'.repeat(1001) });
    assert.deepEqual(rules(errors), ['too_long:metaDescription']);
  });

  test('a non-object is a shape error', () => {
    assert.deepEqual(rules(normalizeSeo('nope').errors), ['bad_type:seo']);
  });

  test('emptySeo has every field', () => {
    assert.deepEqual(Object.keys(emptySeo()).sort(), [...SEO_FIELDS].sort());
  });
});

describe('checkSeo', () => {
  const ok = { ...emptySeo(), metaTitle: 'Pricing — From {priceFrom} a Year', metaDescription: 'Starts at ₹6,500 a year.' };

  test('a clean page passes with no errors', () => {
    assert.deepEqual(checkSeo(ok, { route: '/pricing' }).errors, []);
  });

  test('canonical must be blank or on restrobomb.com over https', () => {
    for (const bad of ['http://restrobomb.com/x', 'https://www.restrobomb.com/x', 'https://evil.com/', '/pricing', 'https://restrobomb.com.evil.com/']) {
      assert.deepEqual(rules(checkSeo({ ...ok, canonical: bad }, { route: '/pricing' }).errors), ['canonical_off_domain:canonical'], bad);
    }
    for (const good of ['', 'https://restrobomb.com', 'https://restrobomb.com/', 'https://restrobomb.com/pricing']) {
      assert.deepEqual(checkSeo({ ...ok, canonical: good }, { route: '/pricing' }).errors, [], good);
    }
  });

  test('no "| RestroBomb" in either title', () => {
    const { errors } = checkSeo({ ...ok, metaTitle: 'Pricing | RestroBomb', ogTitle: 'X |RestroBomb' }, { route: '/pricing' });
    assert.deepEqual(rules(errors).sort(), ['brand_repeated:metaTitle', 'brand_repeated:ogTitle']);
  });

  test('competitor names are refused outside /vs/ and allowed on it', () => {
    const seo = { ...ok, ogDescription: 'Better than Petpooja' };
    assert.deepEqual(rules(checkSeo(seo, { route: '/pricing' }).errors), ['competitor_named:ogDescription']);
    assert.deepEqual(checkSeo(seo, { route: '/vs/petpooja' }).errors, []);
  });

  test('only the published price may appear as a rupee figure', () => {
    assert.deepEqual(rules(checkSeo({ ...ok, metaDescription: 'Now ₹4,999 a year' }, { route: '/pricing' }).errors), ['price_figure:metaDescription']);
    assert.deepEqual(checkSeo({ ...ok, metaDescription: 'From ₹ 6,500' }, { route: '/pricing' }).errors, []);
  });

  test('ogImage must be https', () => {
    assert.deepEqual(rules(checkSeo({ ...ok, ogImage: 'http://cdn/x.png' }, { route: '/faq' }).errors), ['og_image_not_https:ogImage']);
  });

  test('unknown and out-of-scope tokens are errors', () => {
    const { errors } = checkSeo({ ...ok, metaTitle: '{nope}', ogTitle: 'vs {competitorName}' }, { route: '/faq' });
    assert.deepEqual(rules(errors).sort(), ['bad_token:metaTitle', 'bad_token:ogTitle']);
  });

  test('long title and description only warn', () => {
    const { errors, warnings } = checkSeo({ ...ok, metaTitle: 'x'.repeat(61), metaDescription: 'y'.repeat(161) }, { route: '/faq' });
    assert.deepEqual(errors, []);
    assert.deepEqual(rules(warnings).sort(), ['long:metaDescription', 'long:metaTitle']);
  });

  test('a missing or null seo object checks as empty', () => {
    assert.deepEqual(checkSeo(null, { route: '/faq' }), { errors: [], warnings: [] });
  });
});
