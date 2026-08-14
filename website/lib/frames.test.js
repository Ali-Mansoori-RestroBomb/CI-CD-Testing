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

// The whole page's image budget is 900KB; frames are the bulk of it.
test('total frame weight stays well inside the page budget', () => {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const total = Object.values(m.frames).reduce((n, f) => n + f.bytes, 0);
  assert.ok(total <= 900 * 1024, `frames total ${Math.round(total / 1024)}KB, over the 900KB page budget`);
});

test('no frame path, alt or caption leaks an email address', () => {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const [id, f] of Object.entries(m.frames)) {
    assert.doesNotMatch(f.src, /@/, `${id} path contains an @`);
    assert.doesNotMatch(f.caption, /@/, `${id} caption contains an @`);
    assert.doesNotMatch(f.alt, /@/, `${id} alt contains an @`);
  }
});
