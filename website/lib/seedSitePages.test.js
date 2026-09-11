import { test } from 'node:test';
import assert from 'node:assert/strict';

import { seoSeedOps, seoFromDefaults } from '../scripts/seed-site-pages.mjs';
import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
import { SEO_FIELDS } from '../../server/src/cms/pure/seoRules.js';

const NOW = new Date('2026-09-11T00:00:00Z');
const ops = seoSeedOps({ now: NOW });
const upserts = ops.filter((o) => o.updateOne.upsert);
const liveFills = ops.filter((o) => !o.updateOne.upsert);

test('one upsert per registry route, one live fill per page route', () => {
  assert.equal(upserts.length, SITE_ROUTES.length);
  assert.equal(liveFills.length, 20);
});

test('live.seo is only ever filled where it is still null', () => {
  for (const op of liveFills) {
    assert.equal(op.updateOne.filter['live.seo'], null);
    assert.deepEqual(Object.keys(op.updateOne.update.$set), ['live.seo']);
  }
});

test('an upsert never touches live values or drafts on an existing page', () => {
  for (const op of upserts) {
    const set = Object.keys(op.updateOne.update.$set);
    assert.ok(!set.some((k) => k.startsWith('live') || k.startsWith('draft')), set.join(','));
    assert.deepEqual(op.updateOne.update.$setOnInsert.live, { seo: null, content: null, schemaVersion: 0 });
  }
});

test('@shared gets a document but no SEO', () => {
  const shared = upserts.find((o) => o.updateOne.filter.route === '@shared');
  assert.equal(shared.updateOne.update.$set.seoDefaults, undefined);
  assert.ok(!liveFills.some((o) => o.updateOne.filter.route === '@shared'));
});

test('seeded SEO carries every field, tokens intact', () => {
  const pricing = liveFills.find((o) => o.updateOne.filter.route === '/pricing').updateOne.update.$set['live.seo'];
  assert.deepEqual(Object.keys(pricing).sort(), [...SEO_FIELDS].sort());
  assert.match(pricing.metaTitle, /\{priceFrom\}/);
  assert.equal(pricing.canonical, '');
  assert.equal(pricing.noindex, false);
});

test('seoFromDefaults leaves optional social fields blank when there is no default', () => {
  const seo = seoFromDefaults({ metaTitle: 'T', metaDescription: 'D' });
  assert.equal(seo.ogTitle, '');
  assert.equal(seo.ogDescription, '');
});
