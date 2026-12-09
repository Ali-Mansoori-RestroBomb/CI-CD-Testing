// CMS_ROUTE_SOURCE lets the cutover harness build a wave both ways. It must
// never be usable against the real CMS, or a live build could be pointed at
// the wrong source.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { routesWithOverride } from '../scripts/fetch-cms-snapshot.mjs';
import { defaultPages } from '../scripts/stub-cms.mjs';
import { text, group } from '../../server/src/cms/pure/fields.js';

const ROUTES = [
  { route: '/faq', schemaKey: 'faq', contentSource: 'code', wave: 1 },
  { route: '/terms', schemaKey: 'legal', contentSource: 'code', wave: 1 },
];

describe('routesWithOverride', () => {
  test('no override leaves the registry as it is', () => {
    assert.equal(routesWithOverride(ROUTES, undefined, 'https://api.restrobomb.com/api/v1/cms/build'), ROUTES);
  });

  test('against the local stub, a route can be switched either way', () => {
    const out = routesWithOverride(ROUTES, '{"/faq":"cms"}', 'http://127.0.0.1:4546');
    assert.equal(out.find((r) => r.route === '/faq').contentSource, 'cms');
    assert.equal(out.find((r) => r.route === '/terms').contentSource, 'code');
    assert.equal(routesWithOverride(ROUTES, { '/faq': 'cms' }, 'http://localhost:4546')[0].contentSource, 'cms');
  });

  test('against any other CMS it is refused', () => {
    assert.throws(() => routesWithOverride(ROUTES, '{"/faq":"cms"}', 'https://api.restrobomb.com/api/v1/cms/build'), /only for local builds/);
  });

  test('an unknown route or source is refused', () => {
    assert.throws(() => routesWithOverride(ROUTES, '{"/nope":"cms"}', 'http://127.0.0.1:4546'), /"\/nope"/);
    assert.throws(() => routesWithOverride(ROUTES, '{"/faq":"draft"}', 'http://127.0.0.1:4546'), /"code" or "cms"/);
  });
});

describe('defaultPages', () => {
  test('serves every route that has code content and a schema, as a seed would store it', () => {
    const schemas = { faq: { key: 'faq', version: 2, tokens: [], fields: { hero: group({ title: text() }) } } };
    const codeContent = { '/faq': { hero: { title: 'Questions' } } };
    assert.deepEqual(defaultPages(ROUTES, codeContent, schemas), [
      { route: '/faq', schemaKey: 'faq', schemaVersion: 2, seo: null, content: { hero: { title: 'Questions' } }, lastAppliedAt: null },
    ]);
  });
});
