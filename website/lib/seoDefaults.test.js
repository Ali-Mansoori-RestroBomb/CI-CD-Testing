import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SEO_DEFAULTS } from './seo/defaults.js';
import { PAGE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
import { checkSeo, emptySeo } from '../../server/src/cms/pure/seoRules.js';
import * as pure from '../../server/src/cms/pure/siteConstants.js';
import { PRICE_FROM, PRICE_PERIOD, PRICE_LINE } from '../data/pricing.js';

test('there is a default for every page route and nothing else', () => {
  assert.deepEqual(Object.keys(SEO_DEFAULTS).sort(), PAGE_ROUTES.map((r) => r.route).sort());
});

test('every default has a title and a description', () => {
  for (const [route, d] of Object.entries(SEO_DEFAULTS)) {
    assert.ok(d.metaTitle?.trim(), `${route} metaTitle`);
    assert.ok(d.metaDescription?.trim(), `${route} metaDescription`);
  }
});

test('every default passes the rules the CMS will enforce — the seed copies them into live', () => {
  for (const [route, d] of Object.entries(SEO_DEFAULTS)) {
    const { errors } = checkSeo({ ...emptySeo(), ...d }, { route });
    assert.deepEqual(errors, [], `${route}: ${errors.map((e) => e.message).join('; ')}`);
  }
});

test('the server’s copy of the price matches the site’s', () => {
  assert.equal(pure.PRICE_FROM, PRICE_FROM);
  assert.equal(pure.PRICE_PERIOD, PRICE_PERIOD);
  assert.equal(pure.PRICE_LINE, PRICE_LINE);
});
