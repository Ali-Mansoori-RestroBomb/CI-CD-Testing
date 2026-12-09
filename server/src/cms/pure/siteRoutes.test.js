import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SITE_ROUTES, PAGE_ROUTES, routeEntry, isCompareRoute } from './siteRoutes.js';

describe('siteRoutes', () => {
  test('every route appears once', () => {
    const routes = SITE_ROUTES.map((r) => r.route);
    assert.equal(new Set(routes).size, routes.length);
  });

  test('twenty real pages plus the shared-blocks entry', () => {
    assert.equal(PAGE_ROUTES.length, 20);
    assert.equal(SITE_ROUTES.length, 21);
    assert.equal(SITE_ROUTES[0].route, '@shared');
  });

  test('every entry is complete and well-typed', () => {
    for (const r of SITE_ROUTES) {
      assert.ok(r.label && r.group && r.schemaKey, `${r.route} is missing label/group/schemaKey`);
      assert.ok(['code', 'cms'].includes(r.contentSource), `${r.route} contentSource`);
      assert.ok([1, 2, 3].includes(r.wave), `${r.route} wave`);
      if (r.route.startsWith('/')) {
        assert.ok(r.sitemap && typeof r.sitemap.priority === 'number', `${r.route} needs sitemap hints`);
      } else {
        assert.equal(r.sitemap, null, `${r.route} is not a URL, so it has no sitemap entry`);
      }
    }
  });

  test('wave 1 is on the CMS, and nothing else is', () => {
    const onCms = SITE_ROUTES.filter((r) => r.contentSource === 'cms').map((r) => r.route).sort();
    assert.deepEqual(onCms, ['/', '/blog', '/book-demo', '/faq', '/glossary', '/pricing', '/privacy', '/terms']);
    for (const r of SITE_ROUTES) {
      assert.equal(r.contentSource === 'cms', r.wave === 1 && r.route.startsWith('/'), `${r.route} is on the wrong source for wave ${r.wave}`);
    }
  });

  test('routeEntry and isCompareRoute', () => {
    assert.equal(routeEntry('/pricing').schemaKey, 'pricing');
    assert.equal(routeEntry('/nope'), null);
    assert.equal(isCompareRoute('/vs/dotpe'), true);
    assert.equal(isCompareRoute('/pricing'), false);
    assert.equal(isCompareRoute(undefined), false);
  });

  test('home and pricing cut over in wave 1; chotu and the shared blocks stay in wave 3', () => {
    assert.equal(routeEntry('/').wave, 1);
    assert.equal(routeEntry('/pricing').wave, 1);
    assert.equal(routeEntry('/chotu').wave, 3);
    assert.equal(routeEntry('@shared').wave, 3);
  });
});
