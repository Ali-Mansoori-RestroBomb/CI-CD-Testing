import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { HOME_PAGE } from '../data/pages/home.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = readFileSync(join(root, 'app', 'page.js'), 'utf8');
const journeys = readFileSync(join(root, 'data', 'journeys.js'), 'utf8');
const site = readFileSync(join(root, 'data', 'site.js'), 'utf8');
const home = readFileSync(join(root, 'data', 'pages', 'home.js'), 'utf8');
const manifest = JSON.parse(readFileSync(join(root, 'public', 'frames', 'manifest.json'), 'utf8'));

/** Every sequence the homepage renders, desktop and phone-twin alike. */
const rendered = [
  ...[...page.matchAll(/<FrameSequence\s+sequence="([a-z-]+)"/g)].map(([, id]) => id),
  ...[...page.matchAll(/mobileSequence="([a-z-]+)"/g)].map(([, id]) => id),
];

test('every section the rail lists is a section the page renders', () => {
  const ids = new Set([...page.matchAll(/\bid="([a-z-]+)"/g)].map(([, id]) => id));
  const listed = HOME_PAGE.sections.map((s) => s.id);
  assert.ok(listed.length > 0, 'the section list is gone');
  for (const id of listed) {
    assert.ok(ids.has(id), `the rail links to #${id}, which no section renders`);
  }
});

test('the homepage renders at least the four order channels plus marketing', () => {
  for (const id of ['floor', 'guest', 'delivery', 'kiosk', 'marketing']) {
    assert.ok(rendered.includes(id), `homepage no longer renders the "${id}" sequence`);
  }
});

// The two desktop sequences are unreadable at 360px, so each has a phone twin.
// Losing one silently would put a five-pixel-tall screenshot on every phone.
test('the desktop sequences keep their phone twins', () => {
  for (const id of ['floor-m', 'marketing-m']) {
    assert.ok(rendered.includes(id), `the "${id}" phone twin is no longer wired up`);
  }
});

test('every sequence the homepage renders has frames and a journey', () => {
  for (const id of rendered) {
    const frames = Object.keys(manifest.frames).filter((k) => k.startsWith(`${id}/`));
    assert.ok(frames.length > 0, `page.js renders "${id}" but no frames exist for it`);
    // Keys with a dash are quoted object keys — 'floor-m': [...] — so the
    // quotes are optional in the match rather than absent from it.
    assert.match(
      journeys,
      new RegExp(`\\n\\s{2}'?${id}'?:\\s*\\[`),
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
  for (const [file, src] of [['data/site.js', site], ['data/pages/home.js', home]]) {
    const copy = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(copy, /₹649/, `${file} still quotes ₹649`);
    assert.doesNotMatch(copy, /₹1,999/, `${file} still quotes the old Growth price`);
  }
});

test('the brain section names twelve skills, each with a line', () => {
  const skills = HOME_PAGE.brain.skills;
  assert.equal(skills.length, 12, `expected twelve skills, found ${skills.length}`);
  for (const s of skills) assert.ok(s.name && s.line, `skill "${s.name}" has no line`);
  const names = skills.map((s) => s.name);
  assert.equal(new Set(names).size, names.length, 'a skill is listed twice');
});

// Wave 1 shipped dead nav anchors and it took a whole-branch review to find
// them. Removing the feature-slider section broke the hero's own "watch the
// brain work" button, which still pointed at #features — same bug, same day.
test('every in-page anchor resolves to a section the homepage renders', () => {
  const ids = new Set([...page.matchAll(/\bid="([a-z-]+)"/g)].map(([, id]) => id));
  const sources = {
    'app/page.js': page,
    'components/site/Hero.jsx': readFileSync(join(root, 'components', 'site', 'Hero.jsx'), 'utf8'),
    'components/site/Nav.jsx': readFileSync(join(root, 'components', 'site', 'Nav.jsx'), 'utf8'),
  };
  for (const [file, src] of Object.entries(sources)) {
    for (const [, anchor] of src.matchAll(/href="#([a-z-]+)"/g)) {
      assert.ok(ids.has(anchor), `${file} links to #${anchor}, which the homepage does not render`);
    }
  }
});

// public/screens and public/screenshots held real Sip & Kush captures with an
// owner email and a customer's full name in them. They are deleted; this stops
// a future <img> from resurrecting the path.
test('nothing references the deleted PII screenshot directories', () => {
  for (const src of [page, site, home]) {
    assert.doesNotMatch(src, /\/screens\//, 'a deleted PII screenshot path is referenced again');
    assert.doesNotMatch(src, /\/screenshots\//, 'a deleted PII screenshot path is referenced again');
  }
});
