// Pages and posts an editor marked noindex must not be listed in the
// sitemap, nor a page whose canonical points at another URL; an applied page
// reports its apply date as lastModified.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';

const TOKEN = 'sitemap-noindex-token';
const POSTS = [
  { slug: 'listed-post', title: 'Listed', metaTitle: 'Listed', metaDescription: 'x', body: 'x', category: 'Operations', date: '2026-01-15', relatedSlugs: [] },
  { slug: 'hidden-post', title: 'Hidden', metaTitle: 'Hidden', metaDescription: 'x', body: 'x', category: 'Growth', date: '2026-02-02', relatedSlugs: [], noindex: true },
];

test('noindex pages and posts, and pages canonicalised elsewhere, are left out; an applied page carries its apply date', async () => {
  const server = http.createServer((req, res) => {
    if (req.url !== '/posts' || req.headers['x-cms-build-token'] !== TOKEN) return res.writeHead(401).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ posts: POSTS }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const snapshot = join(mkdtempSync(join(tmpdir(), 'sitemap-noindex-')), 'pages.json');
  writeFileSync(snapshot, JSON.stringify({
    routes: SITE_ROUTES,
    pages: [
      { route: '/glossary', seo: { noindex: true } },
      { route: '/faq', seo: { canonical: 'https://restrobomb.com/faq' }, lastAppliedAt: '2026-09-01T10:00:00.000Z' },
      { route: '/terms', seo: { canonical: 'https://restrobomb.com/privacy' } },
      { route: '/', seo: { canonical: 'https://restrobomb.com' } },
      { route: '/pricing', seo: { canonical: 'https://restrobomb.com/' } },
      { route: '/blog', seo: { canonical: '   ' } },
      // Never rendered (meta.js falls back to self), so still self-canonical.
      { route: '/privacy', seo: { canonical: 'https://evil.com/privacy' } },
    ],
  }));
  process.env.CMS_BUILD_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.CMS_BUILD_TOKEN = TOKEN;
  process.env.CMS_SNAPSHOT_PATH = snapshot;

  try {
    const { default: sitemap } = await import('../app/sitemap.js');
    const entries = await sitemap();
    const urls = entries.map((e) => e.url);

    assert.ok(!urls.includes('https://restrobomb.com/glossary'), 'noindex page listed');
    assert.ok(!urls.includes('https://restrobomb.com/blog/hidden-post'), 'noindex post listed');
    assert.ok(urls.includes('https://restrobomb.com/blog/listed-post'));
    assert.ok(!urls.includes('https://restrobomb.com/terms'), 'page canonicalised to another URL listed');
    assert.ok(!urls.includes('https://restrobomb.com/pricing'), 'page canonicalised to the home page listed');
    assert.ok(urls.includes('https://restrobomb.com/'), 'home with its own canonical (no slash) dropped');
    assert.ok(urls.includes('https://restrobomb.com/blog'), 'blank canonical means self');
    assert.ok(urls.includes('https://restrobomb.com/privacy'), 'an off-domain canonical never renders, so the page is still itself');
    const faq = entries.find((e) => e.url === 'https://restrobomb.com/faq');
    assert.ok(faq, 'page whose canonical is its own URL dropped');
    assert.equal(faq.lastModified.toISOString(), '2026-09-01T10:00:00.000Z');
  } finally {
    server.close();
    delete process.env.CMS_BUILD_URL;
    delete process.env.CMS_BUILD_TOKEN;
    delete process.env.CMS_SNAPSHOT_PATH;
  }
});
