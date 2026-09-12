// The snapshot is the build's only view of the CMS pages. Every failure must
// leave NO snapshot behind — a stale file from an earlier run would let a
// broken build quietly ship yesterday's SEO.

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fetchSnapshot, validatePages } from '../scripts/fetch-cms-snapshot.mjs';
import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';

const ALL_ON_CODE = SITE_ROUTES.map((r) => ({ ...r, contentSource: 'code' }));

const feed = (pages, { status = 200 } = {}) => async (url, init) => {
  feed.lastUrl = url;
  feed.lastHeaders = init.headers;
  return { ok: status < 300, status, statusText: 'x', json: async () => ({ pages }) };
};

describe('fetchSnapshot', () => {
  let out;
  beforeEach(() => {
    out = join(mkdtempSync(join(tmpdir(), 'cms-snap-')), 'pages.json');
    writeFileSync(out, '{"stale":true}');
  });

  const opts = (fetchImpl) => ({ url: 'http://cms.test/api/v1/cms/build/', token: 't0k', out, fetchImpl, routes: ALL_ON_CODE });

  test('writes routes and pages, and asks the feed with the token', async () => {
    const { count } = await fetchSnapshot(opts(feed([{ route: '/faq', schemaKey: 'faq', schemaVersion: 0, seo: { metaTitle: 'FAQ' }, content: null, lastAppliedAt: null }])));
    assert.equal(count, 1);
    assert.equal(feed.lastUrl, 'http://cms.test/api/v1/cms/build/pages');
    assert.equal(feed.lastHeaders['x-cms-build-token'], 't0k');
    const snap = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(snap.routes.length, 21);
    assert.equal(snap.pages[0].seo.metaTitle, 'FAQ');
  });

  test('an empty feed is a valid snapshot', async () => {
    await fetchSnapshot(opts(feed([])));
    assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).pages, []);
  });

  test('a failed fetch throws and leaves no snapshot', async () => {
    await assert.rejects(() => fetchSnapshot(opts(feed([], { status: 502 }))), /502/);
    assert.equal(existsSync(out), false);
  });

  test('a network error throws and leaves no snapshot', async () => {
    await assert.rejects(() => fetchSnapshot(opts(async () => { throw new Error('ECONNREFUSED'); })), /ECONNREFUSED/);
    assert.equal(existsSync(out), false);
  });

  test('missing env throws and leaves no snapshot', async () => {
    await assert.rejects(() => fetchSnapshot({ url: '', token: '', out, fetchImpl: feed([]) }), /CMS_BUILD_URL/);
    assert.equal(existsSync(out), false);
  });

  test('a policy violation fails the build and leaves no snapshot', async () => {
    await assert.rejects(
      () => fetchSnapshot(opts(feed([{ route: '/faq', seo: { canonical: 'https://evil.com/' } }]))),
      /\/faq: Canonical/,
    );
    assert.equal(existsSync(out), false);
  });
});

describe('validatePages', () => {
  test('pages for routes the registry does not know are dropped, not fatal', () => {
    const { problems, kept } = validatePages([{ route: '/gone', seo: null }, { route: '/faq', seo: null }], { routes: ALL_ON_CODE });
    assert.deepEqual(problems, []);
    assert.deepEqual(kept.map((p) => p.route), ['/faq']);
  });

  test('a non-array feed is a problem', () => {
    assert.equal(validatePages(undefined).problems.length, 1);
  });

  test('a route on the CMS with no content in the feed stops the build', () => {
    const { problems } = validatePages([]);
    assert.match(problems.join('\n'), /\/faq: served from the CMS, but the CMS has no content for it/);
  });
});
