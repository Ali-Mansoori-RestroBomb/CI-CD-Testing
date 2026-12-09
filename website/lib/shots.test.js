import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHOTS } from '../scripts/capture/shots.js';

const APPS = ['dashboard', 'pwa', 'fleet'];

test('every shot is completely specified', () => {
  assert.ok(SHOTS.length > 0, 'no shots declared');
  for (const s of SHOTS) {
    assert.match(s.id, /^[a-z-]+\/\d{2}-[a-z-]+$/, `bad id: ${s.id}`);
    assert.ok(APPS.includes(s.app), `${s.id} has unknown app ${s.app}`);
    assert.ok(s.route?.startsWith('/'), `${s.id} route must be a path`);
    assert.ok(s.viewport?.width > 0 && s.viewport?.height > 0, `${s.id} needs a viewport`);
    assert.ok(s.dpr >= 1, `${s.id} needs a device scale factor`);
    assert.ok(s.waitFor, `${s.id} needs a deterministic wait anchor`);
    assert.ok(s.width > 0, `${s.id} needs a delivered width`);
    assert.ok(s.alt, `${s.id} needs alt text`);
    assert.ok(s.caption, `${s.id} needs a caption`);
  }
});

test('shot ids are unique', () => {
  const ids = SHOTS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('no shot waits on a fixed sleep', () => {
  for (const s of SHOTS) {
    assert.notEqual(typeof s.waitFor, 'number', `${s.id} waits on a timeout, not a selector`);
  }
});

// Frames in one sequence are stacked and cross-faded, so a mismatch in clip
// or delivered width makes the container jump on every step.
test('a sequence shares one clip size and delivered width', () => {
  const bySequence = {};
  for (const s of SHOTS) {
    const seq = s.id.split('/')[0];
    (bySequence[seq] ||= []).push(s);
  }
  for (const [seq, shots] of Object.entries(bySequence)) {
    const shapes = new Set(shots.map((s) => `${s.clip.width}x${s.clip.height}@${s.width}`));
    assert.equal(shapes.size, 1, `sequence "${seq}" mixes frame shapes: ${[...shapes].join(', ')}`);
  }
});

test('captions and alt text never leak an email address', () => {
  for (const s of SHOTS) {
    assert.doesNotMatch(s.alt, /@/, `${s.id} alt text contains an @ — possible PII`);
    assert.doesNotMatch(s.caption, /@/, `${s.id} caption contains an @ — possible PII`);
  }
});
