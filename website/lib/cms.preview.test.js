// Preview builds read posts waiting for review. Kept in its own file:
// cms.js memoises the fetched posts per process.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { fetchPublishedPosts, assertPublishable } from './cms.js';

const post = (over = {}) => ({ slug: 's', title: 'T', metaTitle: 'T', metaDescription: 'D', body: 'Words.', relatedSlugs: [], ...over });

function quietly(fn) {
  const warned = [];
  const original = console.warn;
  console.warn = (...args) => warned.push(args.join(' '));
  try {
    fn();
  } finally {
    console.warn = original;
  }
  return warned;
}

test('in preview, policy problems are warnings; unsafe markup still stops the build', () => {
  const competitor = [post({ metaTitle: 'Better than Petpooja' })];
  assert.throws(() => assertPublishable(competitor), /competitor/);
  const warned = quietly(() => assertPublishable(competitor, { preview: true }));
  assert.match(warned.join('\n'), /competitor/);

  const script = [post({ body: '<script>alert(1)</script>' })];
  assert.throws(() => assertPublishable(script, { preview: true }), /<script>/);
});

test('a preview build asks the feed for ?mode=preview', async () => {
  let seen = '';
  const server = await new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      seen = req.url;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ posts: [post()] }));
    });
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
  process.env.CMS_BUILD_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.CMS_BUILD_TOKEN = 'preview-test-token';
  process.env.CMS_MODE = 'preview';
  try {
    const posts = await fetchPublishedPosts();
    assert.equal(seen, '/posts?mode=preview');
    assert.equal(posts[0].slug, 's');
  } finally {
    delete process.env.CMS_MODE;
    await new Promise((r) => server.close(r));
  }
});
