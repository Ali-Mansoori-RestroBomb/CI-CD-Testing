import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = readFileSync(join(root, 'app', 'page.js'), 'utf8');
const journeys = readFileSync(join(root, 'data', 'journeys.js'), 'utf8');
const site = readFileSync(join(root, 'data', 'site.js'), 'utf8');
const manifest = JSON.parse(readFileSync(join(root, 'public', 'frames', 'manifest.json'), 'utf8'));

/** Every <FrameSequence sequence="x"> the homepage renders. */
const rendered = [...page.matchAll(/<FrameSequence\s+sequence="([a-z-]+)"/g)].map(([, id]) => id);

test('the homepage renders at least the four order channels plus marketing', () => {
  for (const id of ['floor', 'guest', 'delivery', 'kiosk', 'marketing']) {
    assert.ok(rendered.includes(id), `homepage no longer renders the "${id}" sequence`);
  }
});

test('every sequence the homepage renders has frames and a journey', () => {
  for (const id of rendered) {
    const frames = Object.keys(manifest.frames).filter((k) => k.startsWith(`${id}/`));
    assert.ok(frames.length > 0, `page.js renders "${id}" but no frames exist for it`);
    assert.match(
      journeys,
      new RegExp(`\\n\\s{2}${id}:\\s*\\[`),
      `"${id}" has no journey, so its rail would silently fall back to dots`,
    );
  }
});

// The site said "from ₹649/month" while the product's own config said the POS
// floor was ₹999 and three other files on this site already agreed with it.
// A public price that undercuts the real one by 35% is the expensive kind of
// stale copy, so it gets a test rather than a memory.
test('no plan price undercuts the real floor', () => {
  // Comments stripped first: the file explains the old ₹649 in a comment, and
  // this test is about the copy that ships, not the prose about it.
  const copy = site.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(copy, /₹649/, 'data/site.js still quotes ₹649');
  assert.doesNotMatch(copy, /₹1,999/, 'data/site.js still quotes the old Growth price');
});

test('the brain section names twelve skills, each with a line', () => {
  const block = site.match(/skills:\s*\[([\s\S]*?)\n\s{4}\]/);
  assert.ok(block, 'SITE.brain.skills is gone');
  const entries = [...block[1].matchAll(/\{\s*name:\s*'([^']+)',\s*line:\s*'([^']+)'/g)];
  assert.equal(entries.length, 12, `expected twelve skills, found ${entries.length}`);
  const names = entries.map(([, n]) => n);
  assert.equal(new Set(names).size, names.length, 'a skill is listed twice');
});

// public/screens and public/screenshots held real Sip & Kush captures with an
// owner email and a customer's full name in them. They are deleted; this stops
// a future <img> from resurrecting the path.
test('nothing references the deleted PII screenshot directories', () => {
  for (const src of [page, site]) {
    assert.doesNotMatch(src, /\/screens\//, 'a deleted PII screenshot path is referenced again');
    assert.doesNotMatch(src, /\/screenshots\//, 'a deleted PII screenshot path is referenced again');
  }
});
