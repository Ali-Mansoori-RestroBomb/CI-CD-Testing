import { test, describe, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildMetadata, pageMetadata, postMetadata, DEFAULT_OG_IMAGE } from './seo/meta.js';
import { resolveTokens, tokenValues } from './seo/tokens.js';
import { _resetSnapshotForTests } from './content.js';
import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';

const VALUES = { priceFrom: '₹6,500', pricePeriod: 'a year', priceLine: 'Starts at ₹6,500 a year', outletsLive: 31 };
const DEFAULTS = { metaTitle: 'Default title', metaDescription: 'Default description', ogTitle: 'Default social' };

describe('resolveTokens', () => {
  test('replaces known tokens', () => {
    assert.equal(resolveTokens('From {priceFrom}, {outletsLive}+ outlets', VALUES), 'From ₹6,500, 31+ outlets');
  });
  test('an unknown token fails loudly', () => {
    assert.throws(() => resolveTokens('{nope}', VALUES), /\{nope\}/);
  });
  test('a name every object inherits is not a token: it fails rather than printing a function', () => {
    for (const name of ['constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      assert.throws(() => resolveTokens(`Title {${name}}`, VALUES), new RegExp(`Unknown token \\{${name}\\}`), name);
      assert.throws(() => resolveTokens(`Title {${name}}`, tokenValues('/faq')), /Unknown token/, name);
    }
  });
  test('tokenValues reads the price and the live outlet count; /vs/ pages get the vendor name', () => {
    const v = tokenValues('/vs/dotpe');
    assert.equal(v.priceFrom, '₹6,500');
    assert.equal(typeof v.outletsLive, 'number');
    assert.equal(v.competitorName, 'DotPe');
    assert.equal(tokenValues('/faq').competitorName, undefined);
  });
});

describe('buildMetadata', () => {
  test('blank CMS fields fall back to defaults field by field', () => {
    const md = buildMetadata({ path: '/faq', seo: { metaTitle: 'CMS title', metaDescription: '  ' }, defaults: DEFAULTS, values: VALUES });
    assert.equal(md.title, 'CMS title');
    assert.equal(md.description, 'Default description');
    assert.equal(md.openGraph.title, 'Default social');
  });

  test('no seo at all renders the defaults', () => {
    const md = buildMetadata({ path: '/faq', seo: null, defaults: DEFAULTS, values: VALUES });
    assert.equal(md.title, 'Default title');
  });

  test('canonical is always absolute, and an off-domain value never renders', () => {
    assert.equal(buildMetadata({ path: '/faq', seo: {}, defaults: DEFAULTS }).alternates.canonical, 'https://restrobomb.com/faq');
    assert.equal(buildMetadata({ path: '/', seo: {}, defaults: DEFAULTS }).alternates.canonical, 'https://restrobomb.com/');
    assert.equal(buildMetadata({ path: '/faq', seo: { canonical: 'https://restrobomb.com/questions' }, defaults: DEFAULTS }).alternates.canonical, 'https://restrobomb.com/questions');
    assert.equal(buildMetadata({ path: '/faq', seo: { canonical: 'https://evil.com/' }, defaults: DEFAULTS }).alternates.canonical, 'https://restrobomb.com/faq');
  });

  test('social title/description fall back to meta; twitter mirrors open graph', () => {
    const md = buildMetadata({ path: '/x', seo: {}, defaults: { metaTitle: 'T', metaDescription: 'D' } });
    assert.equal(md.openGraph.title, 'T');
    assert.equal(md.openGraph.description, 'D');
    assert.equal(md.openGraph.url, 'https://restrobomb.com/x');
    assert.deepEqual(md.openGraph.images, [DEFAULT_OG_IMAGE]);
    assert.deepEqual(md.twitter, { card: 'summary_large_image', title: 'T', description: 'D', images: ['/og.png'] });
  });

  test('a custom social image replaces the default everywhere', () => {
    const md = buildMetadata({ path: '/x', seo: { ogImage: 'https://cdn/x.png' }, defaults: DEFAULTS });
    assert.deepEqual(md.openGraph.images, [{ url: 'https://cdn/x.png' }]);
    assert.deepEqual(md.twitter.images, ['https://cdn/x.png']);
  });

  test('noindex adds robots; otherwise there is no robots key', () => {
    assert.deepEqual(buildMetadata({ path: '/x', seo: { noindex: true }, defaults: DEFAULTS }).robots, { index: false, follow: true });
    assert.equal('robots' in buildMetadata({ path: '/x', seo: { noindex: false }, defaults: DEFAULTS }), false);
  });

  test('tokens resolve in every text field', () => {
    const md = buildMetadata({ path: '/pricing', seo: { ogDescription: '{priceLine}' }, defaults: { metaTitle: 'From {priceFrom}', metaDescription: 'x' }, values: VALUES });
    assert.equal(md.title, 'From ₹6,500');
    assert.equal(md.openGraph.description, 'Starts at ₹6,500 a year');
  });
});

describe('pageMetadata and postMetadata', () => {
  const dir = mkdtempSync(join(tmpdir(), 'seo-meta-'));
  const snap = join(dir, 'pages.json');

  beforeEach(() => {
    process.env.CMS_SNAPSHOT_PATH = snap;
    _resetSnapshotForTests();
  });
  after(() => {
    delete process.env.CMS_SNAPSHOT_PATH;
    _resetSnapshotForTests();
  });

  test('pageMetadata merges the snapshot over the route’s defaults', () => {
    writeFileSync(snap, JSON.stringify({ routes: SITE_ROUTES, pages: [{ route: '/faq', seo: { metaTitle: 'Edited in the CMS' } }] }));
    const md = pageMetadata('/faq', { values: VALUES });
    assert.equal(md.title, 'Edited in the CMS');
    assert.match(md.description, /How long it takes to go live/);
    assert.equal(md.alternates.canonical, 'https://restrobomb.com/faq');
  });

  test('a route with no CMS record renders its defaults', () => {
    writeFileSync(snap, JSON.stringify({ routes: SITE_ROUTES, pages: [] }));
    assert.equal(pageMetadata('/pricing', { values: VALUES }).title, 'Pricing — From ₹6,500 a Year, Quoted Per Outlet');
  });

  test('an unknown route is a programming error', () => {
    writeFileSync(snap, JSON.stringify({ routes: SITE_ROUTES, pages: [] }));
    assert.throws(() => pageMetadata('/nope', { values: VALUES }), /\/nope/);
  });

  test('a missing snapshot says how to make one', () => {
    process.env.CMS_SNAPSHOT_PATH = join(dir, 'missing.json');
    _resetSnapshotForTests();
    assert.throws(() => pageMetadata('/faq', { values: VALUES }), /fetch-cms-snapshot/);
  });

  test('postMetadata: article type, publish date, the post’s own SEO fields', () => {
    const md = postMetadata({ slug: 'wrong-orders', metaTitle: 'Wrong orders', metaDescription: 'D', date: '2026-03-10', ogTitle: '', noindex: true });
    assert.equal(md.title, 'Wrong orders');
    assert.equal(md.openGraph.type, 'article');
    assert.equal(md.openGraph.publishedTime, '2026-03-10');
    assert.equal(md.alternates.canonical, 'https://restrobomb.com/blog/wrong-orders');
    assert.deepEqual(md.robots, { index: false, follow: true });
  });

  test('postMetadata resolves tokens in the post’s SEO fields with the real values', () => {
    const { priceFrom } = tokenValues('/blog/pricing-explained');
    const md = postMetadata({ slug: 'pricing-explained', metaTitle: 'Plans from {priceFrom}', metaDescription: '{priceLine}.', ogTitle: 'From {priceFrom}', date: '2026-03-10' });
    assert.equal(md.title, `Plans from ${priceFrom}`);
    assert.equal(md.openGraph.title, `From ${priceFrom}`);
    assert.equal(md.twitter.title, `From ${priceFrom}`);
    assert.ok(!md.description.includes('{'), md.description);
  });

  test('postMetadata scopes tokens to the post’s /blog/ route: {competitorName} and unknown tokens fail loudly', () => {
    assert.throws(() => postMetadata({ slug: 'x', metaTitle: 'Versus {competitorName}', metaDescription: 'D' }), /competitorName/);
    assert.throws(() => postMetadata({ slug: 'x', metaTitle: 'T', metaDescription: 'D', ogDescription: '{nope}' }), /\{nope\}/);
  });
});
