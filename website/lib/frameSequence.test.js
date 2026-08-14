import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { nextStep, sequenceFrames } from './frameSequence.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'public', 'frames', 'manifest.json'), 'utf8'));

test('nextStep advances and wraps', () => {
  assert.equal(nextStep(0, 4), 1);
  assert.equal(nextStep(2, 4), 3);
  assert.equal(nextStep(3, 4), 0);
});

test('nextStep is safe for a single-frame sequence', () => {
  assert.equal(nextStep(0, 1), 0);
});

test('sequenceFrames returns a sequence in declared step order', () => {
  const frames = sequenceFrames(manifest, 'counter');
  assert.ok(frames.length >= 2, 'counter sequence needs at least two frames');
  const steps = frames.map((f) => f.id.split('/')[1]);
  assert.deepEqual(steps, [...steps].sort(), 'frames must be ordered by their NN- prefix');
  for (const f of frames) {
    assert.ok(f.src && f.alt && f.caption, `${f.id} is missing render data`);
    assert.ok(f.width > 0 && f.height > 0, `${f.id} is missing intrinsic dimensions`);
  }
});

test('sequenceFrames returns empty for an unknown sequence', () => {
  assert.deepEqual(sequenceFrames(manifest, 'no-such-sequence'), []);
});

// Frames are stacked and cross-faded, so a ratio mismatch makes the container
// jump on every step.
test('every frame in a sequence shares one aspect ratio', () => {
  for (const id of ['counter']) {
    const frames = sequenceFrames(manifest, id);
    const ratios = new Set(frames.map((f) => (f.width / f.height).toFixed(3)));
    assert.equal(ratios.size, 1, `${id} mixes aspect ratios ${[...ratios]} — the container would jump on cross-fade`);
  }
});
