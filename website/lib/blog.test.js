// These are the same guards that used to parse data/blog/posts.jsx as source.
// The posts now come from the CMS, so the guards run against what the build
// actually fetched — which is the thing that becomes HTML.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { assertPublishable, normalizePost, UNSAFE_MARKUP } from './cms.js';

function post(overrides = {}) {
  return {
    slug: 'how-to-reduce-wrong-orders',
    title: 'How to Reduce Wrong Orders',
    metaTitle: 'How to Reduce Wrong Orders: 7 Proven Methods',
    metaDescription: 'Wrong orders cost Indian restaurants 8-12% of revenue.',
    body: '## Heading\n\nWords.',
    category: 'Operations',
    date: '2026-03-10',
    readTime: '9 min read',
    keywords: [],
    relatedSlugs: [],
    ...overrides,
  };
}

describe('assertPublishable', () => {
  test('a clean set passes', () => {
    assert.doesNotThrow(() => assertPublishable([post()]));
  });

  test('an EMPTY set throws', () => {
    // A CMS hiccup that ships a blog index with nothing on it is the worst
    // outcome this design can produce. The build must not survive it.
    assert.throws(() => assertPublishable([]), /no published posts/i);
  });

  test('a competitor named in title or metadata throws', () => {
    assert.throws(() => assertPublishable([post({ metaTitle: 'Better than Petpooja' })]), /competitor/i);
    assert.throws(() => assertPublishable([post({ title: 'Beating DotPe' })]), /competitor/i);
  });

  test('a metaTitle repeating the brand throws', () => {
    assert.throws(() => assertPublishable([post({ metaTitle: 'Guide | RestroBomb' })]), /RestroBomb/);
  });

  // Addendum §4: a dangling related link is not a build-breaking violation.
  // Unpublishing a post, or renaming a live post's slug, can leave another
  // live post pointing at a slug that is no longer in the published set —
  // and neither action revalidates the posts that link to it. If this threw,
  // the fix (unpublish) would be the thing that wedges every later build.
  test('a related link to a post that is not in the set does NOT throw, and is reported as a warning', () => {
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (msg) => warnings.push(msg);
    try {
      assert.doesNotThrow(() => assertPublishable([post({ relatedSlugs: ['mumbai-cafe-technology'] })]));
    } finally {
      console.warn = originalWarn;
    }
    assert.ok(warnings.length >= 1, 'expected a console.warn about the dangling link');
    const warned = warnings.some(
      (m) => m.includes('how-to-reduce-wrong-orders') && m.includes('mumbai-cafe-technology')
    );
    assert.ok(warned, `expected a warning naming both slugs, got: ${warnings.join(' | ')}`);
  });

  test('a related link to another post IN the set is fine', () => {
    const a = post({ slug: 'a', title: 'A', relatedSlugs: ['b'] });
    const b = post({ slug: 'b', title: 'B' });
    assert.doesNotThrow(() => assertPublishable([a, b]));
  });

  test('a real violation alongside a dangling related link still throws, naming only the real violation', () => {
    try {
      assertPublishable([
        post({ title: 'Beating Petpooja', relatedSlugs: ['not-a-real-slug'] }),
      ]);
      assert.fail('should have thrown');
    } catch (err) {
      assert.match(err.message, /competitor/i);
      assert.doesNotMatch(err.message, /not-a-real-slug/);
    }
  });

  test('every violation is listed, not just the first', () => {
    try {
      assertPublishable([post({ title: 'Beating Petpooja', metaTitle: 'Beating Petpooja | RestroBomb' })]);
      assert.fail('should have thrown');
    } catch (err) {
      assert.match(err.message, /competitor/i);
      assert.match(err.message, /RestroBomb/);
    }
  });

  test('a body carrying executable markup throws', () => {
    // MDX parses raw HTML as JSX, so a <script> in a post body becomes a real
    // script tag in the built page. The authors are trusted admins behind
    // superadmin auth — this is the second lock, not the first.
    assert.throws(() => assertPublishable([post({ body: '<script>alert(1)</script>' })]), /script/i);
    assert.throws(() => assertPublishable([post({ body: '<iframe src="x"></iframe>' })]), /iframe/i);
    assert.throws(() => assertPublishable([post({ body: '[click](javascript:alert(1))' })]), /javascript:/i);
  });

  test('prose that merely mentions a tag name is not blocked', () => {
    // "the script the kitchen follows" must not fail a build.
    assert.doesNotThrow(() => assertPublishable([post({ body: 'The script the kitchen follows.' })]));
  });

  // Fix round 1, Fix 2: the old patterns required whitespace or ">" right
  // after the tag name ([\s>]), so `<script{...{}} src=…/>` slipped through
  // — v6 strips the spread and leaves a clean, live <script src=…> element.
  // A word boundary (\b) still requires "<script"/"<iframe" but no longer
  // requires what comes right after it to be whitespace or ">".
  test('a spread attribute on <script> or <iframe> still throws', () => {
    assert.throws(
      () => assertPublishable([post({ body: 'a <script{...{}} src="https://evil.example/x.js" /> b' })]),
      /script/i
    );
    assert.throws(
      () => assertPublishable([post({ body: '<iframe{...{}} src="https://evil.example" />' })]),
      /iframe/i
    );
  });

  test('a tag that merely starts with "script" is not blocked', () => {
    // The word boundary must not fire mid-word: "<scripts>" is a made-up
    // tag name, not the dangerous element, and "t" -> "s" is not a boundary.
    assert.doesNotThrow(() => assertPublishable([post({ body: 'See our <scripts>library</scripts> page.' })]));
  });
});

// Final review I2: deferred at ledger line 265, now closed on both sides.
describe('assertPublishable: document-level tags', () => {
  test('<base>, <meta>, <style> and <link> in a body throw', () => {
    // <base href> retargets every relative link on the page; <meta
    // httpEquiv="refresh"> redirects the reader; <style>/<link> restyle or
    // pull in a stylesheet from anywhere.
    assert.throws(() => assertPublishable([post({ body: '<base href="https://evil.example/" />' })]), /<base>/);
    assert.throws(() => assertPublishable([post({ body: '<meta httpEquiv="refresh" content="0;url=x" />' })]), /<meta>/);
    assert.throws(() => assertPublishable([post({ body: '<style>{"p{color:red}"}</style>' })]), /<style>/);
    assert.throws(() => assertPublishable([post({ body: '<link rel="stylesheet" href="x.css" />' })]), /<link>/);
  });

  test('words that merely start with those tag names are not blocked', () => {
    assert.doesNotThrow(() => assertPublishable([post({ body: 'A <baseline>, <metadata>, <styled> and <links> page.' })]));
  });
});

// One rule list, two enforcement points: the server refuses the post at
// publish (where an editor can fix it), and this build refuses it again
// against the exact bytes that ship. The website build cannot import from
// server/ (Next's build root is website/), so the list is written twice and
// this test is what keeps the two copies identical.
describe('unsafe-markup parity with the server', () => {
  test('lib/cms.js and server blogPolicy.js hold the identical rule list', async () => {
    const { UNSAFE_MARKUP: serverRules } = await import('../../server/src/services/blogPolicy.js');
    const shape = (rules) => rules.map(([re, description]) => [re.source, re.flags, description]);
    assert.deepEqual(shape(UNSAFE_MARKUP), shape(serverRules));
  });
});

// Final review I5: GFM tables (and the styled table/th/td components) only
// exist if the renderer runs remark-gfm. Adding options must not switch
// off next-mdx-remote's JavaScript blocking, which defaults to on only
// while nobody sets it.
describe('post renderer options', () => {
  const pageSource = () => readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'blog', '[slug]', 'page.js'), 'utf8');

  test('app/blog/[slug]/page.js renders with remark-gfm', () => {
    assert.match(pageSource(), /import remarkGfm from 'remark-gfm'/);
    assert.match(pageSource(), /remarkPlugins:\s*\[remarkGfm\]/);
  });

  test('it never turns JavaScript blocking off', () => {
    assert.doesNotMatch(pageSource(), /blockJS\s*:\s*false|blockDangerousJS\s*:\s*false/);
  });
});

describe('normalizePost', () => {
  test('description mirrors metaDescription, as the page components expect', () => {
    assert.equal(normalizePost(post()).description, 'Wrong orders cost Indian restaurants 8-12% of revenue.');
  });

  test('missing list fields become empty arrays rather than undefined', () => {
    const bare = normalizePost({ slug: 'x', title: 'X', body: '', date: '2026-01-01' });
    assert.deepEqual(bare.keywords, []);
    assert.deepEqual(bare.relatedSlugs, []);
  });
});

// Addendum §5: v6 disables MDX JavaScript expressions by default; v5 does
// not. A downgrade — deliberate or accidental (e.g. a caret range resolving
// to a stale lockfile, or someone "fixing" a peer-dep warning) — would
// silently turn a post body into code executed on the production server
// during every build, and nothing else in this suite would notice. This
// reads the source of truth (package.json) the way
// adminManagement.permissions.test.js reads source rather than trusting
// runtime behaviour.
describe('next-mdx-remote version guard', () => {
  test('package.json declares next-mdx-remote major version 6 or higher', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const declared = pkg.dependencies?.['next-mdx-remote'] || pkg.devDependencies?.['next-mdx-remote'];
    assert.ok(declared, 'next-mdx-remote is not declared in package.json');
    const match = declared.match(/(\d+)\.\d+\.\d+/);
    assert.ok(match, `could not parse a version out of "${declared}"`);
    const major = Number(match[1]);
    assert.ok(
      major >= 6,
      `next-mdx-remote is declared as "${declared}" — major version ${major} disables JS-expression ` +
        'blocking that v6+ enables by default (see addendum §1). Do not downgrade.'
    );
  });
});
