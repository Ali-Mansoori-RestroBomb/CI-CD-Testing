// The prebuild is the last gate before content becomes HTML: it runs the
// server's own checkPage on exactly the bytes that ship. Its own file because
// it injects a fixture schema, kept independent of the real wave-1 schemas so
// this test doesn't drift with them.

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fetchSnapshot, validatePages } from '../scripts/fetch-cms-snapshot.mjs';
import { text, textarea, group, list } from '../../server/src/cms/pure/fields.js';
import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';

const ALL_ON_CODE = SITE_ROUTES.map((r) => ({ ...r, contentSource: 'code' }));

const FAQ = {
  key: 'faq',
  version: 1,
  tokens: ['priceFrom'],
  fields: {
    hero: group({ title: text({ max: 60 }) }),
    questions: list({ min: 1, item: group({ q: text({ max: 120 }), a: textarea({ max: 600 }) }) }),
  },
};
const SCHEMAS = { faq: FAQ };
const GOOD = { hero: { title: 'Questions' }, questions: [{ q: 'How long?', a: 'An afternoon.' }] };
const faq = (over = {}) => ({ route: '/faq', schemaKey: 'faq', schemaVersion: 1, seo: null, content: GOOD, lastAppliedAt: null, ...over });
const withAnswer = (a) => faq({ content: { ...GOOD, questions: [{ q: 'How much?', a }] } });

const check = (pages, opts = {}) => validatePages(pages, { schemas: SCHEMAS, routes: ALL_ON_CODE, ...opts });

async function quietly(fn) {
  const original = console.warn;
  const warned = [];
  console.warn = (...args) => warned.push(args.join(' '));
  try {
    return { result: await fn(), warned };
  } finally {
    console.warn = original;
  }
}

describe('validatePages — content', () => {
  test('content that fits its schema and meets policy passes in both modes', () => {
    assert.deepEqual(check([faq()]).problems, []);
    assert.deepEqual(check([faq()], { mode: 'preview' }).problems, []);
  });

  test('content at the wrong schema version stops the build and names the fix', () => {
    const { problems } = check([faq({ schemaVersion: 0 })]);
    assert.match(problems[0], /\/faq: .*migrate-site-content/);
  });

  test('unfinished content stops a live build', () => {
    const unfinished = faq({ content: { ...GOOD, hero: { title: '' } } });
    assert.match(check([unfinished]).problems.join(), /hero\.title is required/);
  });

  test('in a preview, an unfinished draft shows the live values instead, with a warning', () => {
    const LIVE_SEO = { metaTitle: 'Questions — Live' };
    const draft = faq({
      seo: { metaTitle: 'Questions — Draft' },
      content: { ...GOOD, hero: { title: '' } },
      fallback: { seo: LIVE_SEO, content: GOOD, schemaVersion: 1 },
    });
    const { problems, warnings, kept } = check([draft], { mode: 'preview' });
    assert.deepEqual(problems, []);
    assert.match(warnings.join(), /\/faq: draft not shown in the preview — hero\.title is required/);
    assert.deepEqual(kept[0].content, GOOD);
    assert.deepEqual(kept[0].seo, LIVE_SEO);
    assert.equal(kept[0].schemaVersion, 1);
    assert.equal(Object.hasOwn(kept[0], 'fallback'), false, 'the snapshot holds what is shown, nothing else');
  });

  test('in a preview, an unfinished draft with no fallback still stops the build', () => {
    const unfinished = faq({ content: { ...GOOD, hero: { title: '' } } });
    assert.match(check([unfinished], { mode: 'preview' }).problems.join(), /hero\.title is required/);
  });

  test('in a preview, every blocking draft problem falls back: schema version, no schema, integrity', () => {
    const fallback = { seo: null, content: GOOD, schemaVersion: 1 };
    const stale = check([faq({ schemaVersion: 0, fallback })], { mode: 'preview' });
    assert.deepEqual(stale.problems, []);
    assert.match(stale.warnings.join(), /draft not shown in the preview — .*migrate-site-content/);

    const integrity = ({ content }) => (content.hero.title === 'Broken' ? ['frame "kds/9" is not in the frame manifest'] : []);
    const broken = check([faq({ content: { ...GOOD, hero: { title: 'Broken' } }, fallback })], { mode: 'preview', integrity });
    assert.deepEqual(broken.problems, []);
    assert.match(broken.warnings.join(), /draft not shown in the preview — frame "kds\/9"/);
    assert.deepEqual(broken.kept[0].content, GOOD);

    const noSchema = check([faq({ fallback: { seo: null, content: null, schemaVersion: 0 } })], { mode: 'preview', schemas: {} });
    assert.deepEqual(noSchema.problems, []);
    assert.match(noSchema.warnings.join(), /draft not shown in the preview — .*no content schema/);
  });

  test('in a preview, a draft that only breaks policy is still shown, with a warning', () => {
    const page = { ...withAnswer('From ₹999 a month.'), fallback: { seo: null, content: GOOD, schemaVersion: 1 } };
    const { problems, warnings, kept } = check([page], { mode: 'preview' });
    assert.deepEqual(problems, []);
    assert.doesNotMatch(warnings.join(), /draft not shown/);
    assert.equal(kept[0].content.questions[0].a, 'From ₹999 a month.');
  });

  test('in a preview, a fallback that cannot be built blocks as it would live', () => {
    const page = faq({ content: { ...GOOD, hero: { title: '' } }, fallback: { seo: null, content: { ...GOOD, questions: [] }, schemaVersion: 1 } });
    const { problems } = check([page], { mode: 'preview' });
    assert.match(problems.join(), /\/faq: questions needs at least 1 item/);
  });

  test('a live build never uses a fallback, even if one is sent', () => {
    const page = faq({ content: { ...GOOD, hero: { title: '' } }, fallback: { seo: null, content: GOOD, schemaVersion: 1 } });
    const { problems, kept } = check([page]);
    assert.match(problems.join(), /hero\.title is required/);
    assert.equal(kept[0].content.hero.title, '');
  });

  test('a policy problem stops a live build and is only a warning in a preview', () => {
    const live = check([withAnswer('From ₹999 a month.')]);
    assert.match(live.problems.join(), /₹999/);
    const preview = check([withAnswer('From ₹999 a month.')], { mode: 'preview' });
    assert.deepEqual(preview.problems, []);
    assert.match(preview.warnings.join(), /₹999/);
  });

  test('SEO policy is a warning in a preview too', () => {
    const page = faq({ seo: { canonical: 'https://evil.com/' } });
    assert.match(check([page]).problems.join(), /Canonical/);
    assert.match(check([page], { mode: 'preview' }).warnings.join(), /Canonical/);
  });

  test('content with no schema to check it against stops the build', () => {
    assert.match(check([faq()], { schemas: {} }).problems.join(), /no content schema/);
  });

  test('code-integrity problems stop the build', () => {
    const integrity = ({ route }) => [`frame "kds/9" named on ${route} is not in the frame manifest`];
    assert.match(check([faq()], { integrity }).problems.join(), /kds\/9/);
  });
});

describe('fetchSnapshot — modes', () => {
  let out;
  beforeEach(() => {
    out = join(mkdtempSync(join(tmpdir(), 'cms-snap-')), 'pages.json');
    writeFileSync(out, '{"stale":true}');
  });

  const feed = (pages) => {
    const impl = async (url) => {
      impl.lastUrl = url;
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ pages }) };
    };
    return impl;
  };
  const opts = (fetchImpl, extra = {}) => ({ url: 'http://cms.test/api/v1/cms/build', token: 't0k', out, fetchImpl, schemas: SCHEMAS, routes: ALL_ON_CODE, ...extra });

  test('a preview asks for ?mode=preview, records the mode, and prints policy warnings', async () => {
    const impl = feed([withAnswer('From ₹999 a month.')]);
    const { warned } = await quietly(() => fetchSnapshot(opts(impl, { mode: 'preview', sitePreview: '1' })));
    assert.equal(impl.lastUrl, 'http://cms.test/api/v1/cms/build/pages?mode=preview');
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).mode, 'preview');
    assert.match(warned.join('\n'), /₹999/);
  });

  test('a preview writes live values for a page whose draft is unfinished, and says so', async () => {
    const impl = feed([faq({ content: { ...GOOD, hero: { title: '' } }, fallback: { seo: null, content: GOOD, schemaVersion: 1 } })]);
    const { warned } = await quietly(() => fetchSnapshot(opts(impl, { mode: 'preview', sitePreview: '1' })));
    const [page] = JSON.parse(readFileSync(out, 'utf8')).pages;
    assert.deepEqual(page.content, GOOD);
    assert.match(warned.join('\n'), /\/faq: draft not shown in the preview — hero\.title is required/);
  });

  test('a live build asks for /pages exactly as before, and records the mode', async () => {
    const impl = feed([faq()]);
    await fetchSnapshot(opts(impl, { mode: 'live' }));
    assert.equal(impl.lastUrl, 'http://cms.test/api/v1/cms/build/pages');
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).mode, 'live');
  });

  test('a preview refuses to run without SITE_PREVIEW=1, and leaves no snapshot', async () => {
    // Drafts must never be built into a site that is indexable and counts
    // visits: CMS_MODE=preview needs SITE_PREVIEW=1 beside it.
    for (const sitePreview of [undefined, '', '0', 'true']) {
      writeFileSync(out, '{"stale":true}');
      const impl = feed([faq()]);
      await assert.rejects(() => fetchSnapshot(opts(impl, { mode: 'preview', sitePreview })), /SITE_PREVIEW=1/, String(sitePreview));
      assert.equal(existsSync(out), false, String(sitePreview));
      assert.equal(impl.lastUrl, undefined, 'nothing is fetched');
    }
  });

  test('a live build does not need SITE_PREVIEW', async () => {
    await fetchSnapshot(opts(feed([faq()]), { mode: 'live', sitePreview: undefined }));
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).mode, 'live');
  });

  test('an unknown mode throws and leaves no snapshot', async () => {
    await assert.rejects(() => fetchSnapshot(opts(feed([]), { mode: 'draft' })), /CMS_MODE/);
    assert.equal(existsSync(out), false);
  });

  test('content at the wrong schema version throws and leaves no snapshot', async () => {
    await assert.rejects(() => fetchSnapshot(opts(feed([faq({ schemaVersion: 0 })]))), /migrate-site-content/);
    assert.equal(existsSync(out), false);
  });
});
