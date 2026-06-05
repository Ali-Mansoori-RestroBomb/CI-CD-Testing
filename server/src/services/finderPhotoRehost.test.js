import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGooglePhotoUrl,
  r2KeyFor,
  buildHostedSet,
  rehostDoc,
} from './finderPhotoRehost.js';

// ── Task 1: normalizeGooglePhotoUrl ──────────────────────────────────────────
test('replaces an lh3 size token with =w<width>', () => {
  const u = 'https://lh3.googleusercontent.com/p/AF1abcd=s1600-k-no';
  assert.equal(normalizeGooglePhotoUrl(u, 1080), 'https://lh3.googleusercontent.com/p/AF1abcd=w1080');
});

test('appends =w<width> when no size token present', () => {
  const u = 'https://lh3.googleusercontent.com/p/AF1abcd';
  assert.equal(normalizeGooglePhotoUrl(u, 640), 'https://lh3.googleusercontent.com/p/AF1abcd=w640');
});

test('leaves query-style (streetviewpixels) URLs unchanged', () => {
  const u = 'https://streetviewpixels-pa.googleapis.com/v1/thumbnail?cb_client=maps&w=400&h=300';
  assert.equal(normalizeGooglePhotoUrl(u, 1080), u);
});

test('leaves non-google URLs unchanged', () => {
  const u = 'https://example.com/photo.jpg';
  assert.equal(normalizeGooglePhotoUrl(u, 1080), u);
});

// ── Task 2: r2KeyFor + buildHostedSet ────────────────────────────────────────
test('r2KeyFor builds a sanitized object key', () => {
  assert.equal(r2KeyFor('bandra/cafe one', 0), 'finder/photos/bandra-cafe-one/0.jpg');
});

test('buildHostedSet writes ONLY the two hosted fields (no-clobber)', () => {
  const now = new Date('2026-06-05T00:00:00Z');
  const set = buildHostedSet(['https://cdn/x/0.jpg'], now);
  assert.deepEqual(Object.keys(set).sort(), [
    'sources.google.photoUrlsHosted',
    'sources.google.photosHostedAt',
  ]);
  assert.deepEqual(set['sources.google.photoUrlsHosted'], ['https://cdn/x/0.jpg']);
  assert.equal(set['sources.google.photosHostedAt'], now);
});

// ── Task 3: rehostDoc ────────────────────────────────────────────────────────
function fakeRes(ok, ct, bytes = 10) {
  return { ok, headers: { get: () => ct }, arrayBuffer: async () => new Uint8Array(bytes).buffer };
}

test('rehostDoc uploads each valid image and returns hosted urls', async () => {
  const doc = { finderSlug: 'x', sources: { google: { photoUrls: ['a', 'b'] } } };
  const puts = [];
  const hosted = await rehostDoc(doc, {
    fetchImpl: async () => fakeRes(true, 'image/jpeg'),
    putImpl: async ({ key }) => { puts.push(key); return `https://cdn/${key}`; },
  });
  assert.deepEqual(hosted, ['https://cdn/finder/photos/x/0.jpg', 'https://cdn/finder/photos/x/1.jpg']);
  assert.deepEqual(puts, ['finder/photos/x/0.jpg', 'finder/photos/x/1.jpg']);
});

test('rehostDoc skips non-image and non-ok responses', async () => {
  const doc = { finderSlug: 'x', sources: { google: { photoUrls: ['ok', 'bad', 'html'] } } };
  const hosted = await rehostDoc(doc, {
    fetchImpl: async (u) => u.startsWith('ok') ? fakeRes(true, 'image/jpeg')
      : u.startsWith('bad') ? fakeRes(false, 'image/jpeg')
      : fakeRes(true, 'text/html'),
    putImpl: async ({ key }) => `https://cdn/${key}`,
  });
  assert.deepEqual(hosted, ['https://cdn/finder/photos/x/0.jpg']);
});

test('rehostDoc returns [] when a doc has no photoUrls', async () => {
  const hosted = await rehostDoc({ finderSlug: 'x', sources: { google: {} } },
    { fetchImpl: async () => fakeRes(true, 'image/jpeg'), putImpl: async () => 'u' });
  assert.deepEqual(hosted, []);
});
