import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { seoSeedOps, seoFromDefaults, waveSeedOps } from '../scripts/seed-site-pages.mjs';
import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
import { SEO_FIELDS } from '../../server/src/cms/pure/seoRules.js';
import { text } from '../../server/src/cms/pure/fields.js';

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

describe('waveSeedOps', () => {
  const FAQ = { key: 'faq', version: 3, tokens: [], fields: { title: text({ max: 20 }) } };
  const routes = [
    { route: '/faq', schemaKey: 'faq', wave: 1 },
    { route: '/later', schemaKey: 'faq', wave: 2 },
  ];

  test('writes each wave route\'s content only where the CMS has none yet', () => {
    const { ops, problems } = waveSeedOps({ wave: 1, routes, codeContent: { '/faq': { title: 'Questions' } }, schemas: { faq: FAQ } });
    assert.deepEqual(problems, []);
    assert.deepEqual(ops, [{
      updateOne: {
        filter: { route: '/faq', 'live.content': null },
        update: { $set: { 'live.content': { title: 'Questions' }, 'live.schemaVersion': 3 } },
      },
    }]);
  });

  test('content that does not fit, missing content, a missing schema or an empty wave refuses it', () => {
    assert.match(waveSeedOps({ wave: 1, routes, codeContent: { '/faq': { title: 'x'.repeat(21) } }, schemas: { faq: FAQ } }).problems.join('\n'), /\/faq: title is 21 characters/);
    assert.match(waveSeedOps({ wave: 1, routes, codeContent: {}, schemas: { faq: FAQ } }).problems.join('\n'), /\/faq: lib\/codeContent\.js has no content/);
    assert.match(waveSeedOps({ wave: 1, routes, codeContent: { '/faq': { title: 'Q' } }, schemas: {} }).problems.join('\n'), /no "faq" schema/);
    assert.match(waveSeedOps({ wave: 9, routes, codeContent: {}, schemas: {} }).problems.join('\n'), /no routes are in wave 9/);
  });

  test('wave 1 as built: all eight pages fit their schemas and meet policy', () => {
    const { ops, problems } = waveSeedOps({ wave: 1 });
    assert.deepEqual(problems, []);
    assert.deepEqual(ops.map((o) => o.updateOne.filter.route).sort(), ['/', '/blog', '/book-demo', '/faq', '/glossary', '/pricing', '/privacy', '/terms']);
  });
});
