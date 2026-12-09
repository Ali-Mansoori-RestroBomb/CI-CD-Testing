// A preview build shows drafts. None of it may be indexed or counted as a
// visit, whatever an editor set on the page.

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { isPreview } from './preview.js';
import { buildMetadata } from './seo/meta.js';

afterEach(() => { delete process.env.SITE_PREVIEW; });

const md = (seo = null) => buildMetadata({ path: '/faq', seo, defaults: { metaTitle: 'FAQ', metaDescription: 'Answers.' } });

test('preview is on only when SITE_PREVIEW is exactly "1"', () => {
  assert.equal(isPreview(), false);
  process.env.SITE_PREVIEW = '';
  assert.equal(isPreview(), false);
  process.env.SITE_PREVIEW = 'true';
  assert.equal(isPreview(), false);
  process.env.SITE_PREVIEW = '1';
  assert.equal(isPreview(), true);
});

test('in preview every page is noindex, nofollow — even one the CMS leaves indexable', () => {
  process.env.SITE_PREVIEW = '1';
  assert.deepEqual(md().robots, { index: false, follow: false });
  assert.deepEqual(md({ noindex: true }).robots, { index: false, follow: false });
});

test('outside preview, only a noindex page gets robots, and it still follows links', () => {
  assert.equal(md().robots, undefined);
  assert.deepEqual(md({ noindex: true }).robots, { index: false, follow: true });
});
