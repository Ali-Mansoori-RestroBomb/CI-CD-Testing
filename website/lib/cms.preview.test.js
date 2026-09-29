// Preview builds read posts waiting for review. Kept in its own file:
// cms.js memoises the fetched posts per process.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { fetchPublishedPosts, assertPublishable, dropUnbuildableReviews } from './cms.js';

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

test('in preview, a post in review with unsafe markup is dropped with a warning naming it', () => {
  const posts = [post({ slug: 'live', status: 'published' }), post({ slug: 'waiting', status: 'in_review', body: '<iframe src="https://x.test"></iframe>' })];
  let kept;
  const warned = quietly(() => { kept = dropUnbuildableReviews(posts); });
  assert.deepEqual(kept.map((p) => p.slug), ['live']);
  assert.match(warned.join('\n'), /waiting.*<iframe> in the body/);
});

test('in preview, a post in review whose SEO text has a token that cannot resolve is dropped', () => {
  for (const field of ['title', 'metaTitle', 'metaDescription', 'ogTitle', 'ogDescription']) {
    const posts = [post({ slug: 'waiting', status: 'in_review', [field]: 'Us vs {competitorName}' }), post({ slug: 'fine', status: 'in_review', metaTitle: 'From {priceFrom}' })];
    let kept;
    const warned = quietly(() => { kept = dropUnbuildableReviews(posts); });
    assert.deepEqual(kept.map((p) => p.slug), ['fine'], field);
    assert.match(warned.join('\n'), new RegExp(`waiting.*${field}.*\\{competitorName\\}`), field);
  }
});

test('a published post is never dropped: its unsafe markup still stops the build', () => {
  const posts = [post({ slug: 'live', status: 'published', body: '<script>alert(1)</script>', metaTitle: '{nope}' })];
  assert.deepEqual(dropUnbuildableReviews(posts).map((p) => p.slug), ['live']);
  assert.throws(() => assertPublishable(dropUnbuildableReviews(posts), { preview: true }), /<script>/);
});

test('a preview build asks the feed for ?mode=preview', async () => {
  let seen = '';
  const server = await new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      seen = req.url;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ posts: [post({ status: 'published' }), post({ slug: 'unsafe-review', status: 'in_review', body: '<script>alert(1)</script>' })] }));
    });
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
  process.env.CMS_BUILD_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.CMS_BUILD_TOKEN = 'preview-test-token';
  process.env.CMS_MODE = 'preview';
  try {
    let posts;
    const original = console.warn;
    const warned = [];
    console.warn = (...args) => warned.push(args.join(' '));
    try {
      posts = await fetchPublishedPosts();
    } finally {
      console.warn = original;
    }
    assert.equal(seen, '/posts?mode=preview');
    assert.deepEqual(posts.map((p) => p.slug), ['s'], 'the unsafe post in review is dropped, and the build goes on');
    assert.match(warned.join('\n'), /unsafe-review/);
  } finally {
    delete process.env.CMS_MODE;
    await new Promise((r) => server.close(r));
  }
});
