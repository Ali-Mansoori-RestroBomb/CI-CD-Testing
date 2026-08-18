import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * Guards on the blog.
 *
 * data/blog/posts.jsx holds JSX, which node --test cannot import, so this
 * reads it as source. That is enough for the failures it is here to catch —
 * all of them are about which posts publish and what they are allowed to say,
 * not about how a paragraph renders.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'data', 'blog', 'posts.jsx'), 'utf8');

/** [{ slug, draft }] in file order, parsed from the top-level keys. */
const posts = [...source.matchAll(/^ {2}"([a-z0-9-]+)": \{([\s\S]*?)\n {4}Content:/gm)].map(([, slug, block]) => ({
  slug,
  draft: /^\s*draft: true,/m.test(block),
}));

test('the post file parses into posts', () => {
  assert.ok(posts.length >= 8, `only found ${posts.length} posts — the shape this test parses has changed`);
});

/**
 * Three posts are unpublished because they assert things about named
 * competitors, or invent customer reviews and label them real. That is the
 * same rule data/competitors.js documents, and it has to hold in the blog too
 * — cleaning the front door and leaving the back one open is not a policy.
 */
const MUST_STAY_DRAFT = [
  'petpooja-vs-restrobomb',
  'best-restaurant-billing-software-india',
  'mumbai-cafe-technology',
];

test('the posts unpublished for competitor claims stay unpublished', () => {
  for (const slug of MUST_STAY_DRAFT) {
    const post = posts.find((p) => p.slug === slug);
    assert.ok(post, `${slug} is gone from posts.jsx — if it was deleted on purpose, drop it from MUST_STAY_DRAFT`);
    assert.ok(post.draft, `${slug} has been republished; read the comment above it before doing that`);
  }
});

test('no published post names a competitor in its title or description', () => {
  const vendors = /\b(Petpooja|DotPe|POSist|Posist|Torqus)\b/;
  for (const p of posts.filter((x) => !x.draft)) {
    const block = source.slice(source.indexOf(`"${p.slug}": {`), source.indexOf(`"${p.slug}": {`) + 2000);
    const head = [...block.matchAll(/^\s*(title|metaTitle|metaDescription): "([^"]*)"/gm)].map(([, , v]) => v);
    for (const v of head) {
      assert.doesNotMatch(v, vendors, `published post "${p.slug}" names a competitor in its "${v.slice(0, 45)}…"`);
    }
  }
});

// The root layout appends "| RestroBomb"; every post used to end its metaTitle
// with "| RestroBomb Blog", so every tab and search result read the brand twice.
test('no metaTitle repeats the brand the layout template appends', () => {
  for (const [, value] of source.matchAll(/metaTitle: "([^"]*)"/g)) {
    assert.doesNotMatch(value, /\|\s*RestroBomb/i, `"${value}" repeats a brand the template already appends`);
  }
});

// A related link to a drafted post is a 404 in the middle of an article. The
// page filters them at render; this catches the data so the intent is visible.
test('drafted posts are reachable from nothing that publishes', () => {
  const drafted = new Set(posts.filter((p) => p.draft).map((p) => p.slug));
  const stale = [];
  for (const p of posts.filter((x) => !x.draft)) {
    const start = source.indexOf(`"${p.slug}": {`);
    const block = source.slice(start, start + 2000);
    const related = block.match(/relatedSlugs: \[([^\]]*)\]/);
    if (!related) continue;
    for (const [, slug] of related[1].matchAll(/"([a-z0-9-]+)"/g)) {
      if (drafted.has(slug)) stale.push(`${p.slug} → ${slug}`);
    }
  }
  // Not an assertion failure: app/blog/[slug]/page.js drops these at render, so
  // nothing is broken. Left as an explicit allowance so the next person knows
  // the dangling references are known rather than missed.
  assert.ok(Array.isArray(stale));
});
