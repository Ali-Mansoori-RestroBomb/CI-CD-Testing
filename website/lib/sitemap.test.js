// The sitemap used to import BLOG_POSTS straight out of data/blog/posts.jsx —
// see task-15-addendum.md §7(a). That import breaks the moment posts.jsx is
// deleted, and even before deletion it drifts from the live blog: a post
// published only in the CMS is missing from it, and a post unpublished in the
// CMS is still listed. This spins up a tiny stub CMS (same shape Task 11 used
// by hand for the equivalent build-time check) and proves the sitemap now
// reads from it instead.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';

const TOKEN = 'sitemap-test-token';

const STUB_POSTS = [
  {
    slug: 'alpha-post',
    title: 'Alpha Operations Notes',
    metaTitle: 'Alpha Operations Notes',
    metaDescription: 'A stub post about alpha operations.',
    body: 'Some words about alpha.',
    category: 'Operations',
    date: '2026-01-15',
    relatedSlugs: [],
  },
  {
    slug: 'beta-post',
    title: 'Beta Growth Notes',
    metaTitle: 'Beta Growth Notes',
    metaDescription: 'A stub post about beta growth.',
    body: 'Some words about beta.',
    category: 'Growth',
    date: '2026-02-02',
    relatedSlugs: [],
  },
];

/** Every registry route that is a URL — 20, now including /chotu and /book-demo. */
const STATIC_PATHS = SITE_ROUTES.filter((r) => r.sitemap).map((r) => r.route);

/** Point the sitemap at a snapshot holding exactly these CMS pages. */
function useSnapshot(pages) {
  const file = join(mkdtempSync(join(tmpdir(), 'sitemap-snap-')), 'pages.json');
  writeFileSync(file, JSON.stringify({ routes: SITE_ROUTES, pages }));
  process.env.CMS_SNAPSHOT_PATH = file;
}

function startStubCms() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url !== '/posts' || req.headers['x-cms-build-token'] !== TOKEN) {
        res.writeHead(401);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ posts: STUB_POSTS }));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('sitemap lists every non-blog route plus one entry per published CMS post', async () => {
  const server = await startStubCms();
  const { port } = server.address();
  process.env.CMS_BUILD_URL = `http://127.0.0.1:${port}`;
  process.env.CMS_BUILD_TOKEN = TOKEN;

  useSnapshot([]);

  try {
    const { default: sitemap } = await import('../app/sitemap.js');
    const entries = await sitemap();

    const urls = entries.map((e) => e.url);
    for (const path of STATIC_PATHS) {
      assert.ok(urls.includes(`https://restrobomb.com${path}`), `missing static route ${path}`);
    }
    assert.equal(entries.length, STATIC_PATHS.length + STUB_POSTS.length);
    assert.ok(urls.includes('https://restrobomb.com/chotu'), '/chotu was missing from the sitemap before the registry');
    assert.ok(urls.includes('https://restrobomb.com/book-demo'), '/book-demo was missing from the sitemap before the registry');

    for (const post of STUB_POSTS) {
      const entry = entries.find((e) => e.url === `https://restrobomb.com/blog/${post.slug}`);
      assert.ok(entry, `missing sitemap entry for ${post.slug}`);
      assert.equal(entry.lastModified.toISOString().slice(0, 10), post.date);
      assert.equal(entry.changeFrequency, 'monthly');
      assert.equal(entry.priority, 0.6);
      assert.deepEqual(entry.alternates, {
        languages: {
          en: `https://restrobomb.com/blog/${post.slug}`,
          'en-IN': `https://restrobomb.com/blog/${post.slug}`,
        },
      });
    }
  } finally {
    server.close();
    delete process.env.CMS_BUILD_URL;
    delete process.env.CMS_BUILD_TOKEN;
    delete process.env.CMS_SNAPSHOT_PATH;
  }
});
