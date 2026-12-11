import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(root, 'public', 'frames', 'manifest.json');
const MAX_BYTES = 60 * 1024;

test('the frame manifest exists and records its source commit', () => {
  assert.ok(existsSync(manifestPath), 'run `npm run frames` to build public/frames/manifest.json');
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.match(m.capturedFromSha, /^[0-9a-f]{40}$/, 'manifest must record the commit it was captured from');
  assert.ok(Object.keys(m.frames).length > 0, 'manifest declares no frames');
});

test('every manifest frame resolves to a real file within budget', () => {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const [id, f] of Object.entries(m.frames)) {
    const file = join(root, 'public', f.src.replace(/^\//, ''));
    assert.ok(existsSync(file), `${id} points at ${f.src} which does not exist`);
    const bytes = statSync(file).size;
    assert.ok(bytes <= MAX_BYTES, `${id} is ${Math.round(bytes / 1024)}KB, over the 60KB budget`);
    assert.ok(f.width > 0 && f.height > 0, `${id} missing intrinsic dimensions — CLS risk`);
  }
});

/**
 * The budget is 900KB of frames per page, and it is per page on purpose:
 * summing the whole manifest measures a download nobody ever performs, and it
 * would make adding a screen to /features/analytics fail a test about the
 * homepage.
 *
 * A sequence with a `-m` twin is a viewport pair — a desktop visitor loads the
 * wide one, a phone visitor the phone one, never both — so each page is weighed
 * twice and the heavier viewport is the one that has to fit.
 *
 * Declared rather than parsed out of JSX: the mapping is small, and a regex
 * over component props would go quietly wrong the first time somebody passed a
 * sequence name through a variable. The completeness check below is what keeps
 * it honest — a new sequence fails until a page claims it.
 */
const PAGES = {
  '/': ['floor', 'guest', 'delivery', 'kiosk', 'marketing'],
  '/features/qr-ordering': ['guest'],
  '/features/kitchen-display': ['kds'],
  '/features/inventory': ['inv'],
  '/features/analytics': ['analytics'],
};

test('every captured sequence is loaded by some page', () => {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const claimed = new Set(Object.values(PAGES).flat().flatMap((s) => [s, `${s}-m`]));
  const captured = new Set(Object.keys(m.frames).map((id) => id.split('/')[0]));
  for (const seq of captured) {
    assert.ok(claimed.has(seq), `sequence "${seq}" is captured but no page in PAGES loads it — either wire it up or drop it from shots.js`);
  }
});

test('no page loads more than the frame budget in either viewport', () => {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const has = (seq) => Object.keys(m.frames).some((id) => id.startsWith(`${seq}/`));
  const weigh = (seqs) => Object.entries(m.frames)
    .filter(([id]) => seqs.includes(id.split('/')[0]))
    .reduce((n, [, f]) => n + f.bytes, 0);

  for (const [page, sequences] of Object.entries(PAGES)) {
    // A phone loads the `-m` twin where one exists, and the wide one where it does not.
    const phoneSet = sequences.map((s) => (has(`${s}-m`) ? `${s}-m` : s));
    for (const [viewport, set] of [['desktop', sequences], ['phone', phoneSet]]) {
      const bytes = weigh(set);
      assert.ok(
        bytes <= 900 * 1024,
        `${page} loads ${Math.round(bytes / 1024)}KB on ${viewport}, over the 900KB budget`,
      );
    }
  }
});

test('no frame path, alt or caption leaks an email address', () => {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const [id, f] of Object.entries(m.frames)) {
    assert.doesNotMatch(f.src, /@/, `${id} path contains an @`);
    assert.doesNotMatch(f.caption, /@/, `${id} caption contains an @`);
    assert.doesNotMatch(f.alt, /@/, `${id} alt contains an @`);
  }
});
