import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { SHOTS } from '../scripts/capture/shots.js';
import { JOURNEYS } from '../data/journeys.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'public', 'frames', 'manifest.json'), 'utf8'));

// journeys.js names its characters as strings now, so it is plain data that
// node --test can import (it used to import the .jsx characters and had to be
// read as source). The checks are the same: a journey drifting out of step
// with its shots is the failure this guards.

test('every declared journey matches its sequence step for step', () => {
  const sequences = new Set(SHOTS.map((s) => s.id.split('/')[0]));
  for (const id of sequences) {
    const steps = JOURNEYS[id];
    if (!steps) continue; // no journey declared yet — the rail falls back to dots
    const frameCount = Object.keys(manifest.frames).filter((k) => k.startsWith(`${id}/`)).length;
    assert.equal(steps.length, frameCount, `journey "${id}" has ${steps.length} steps but ${frameCount} frames — the rail would fall back to dots`);
  }
});

test('journey steps are fully specified and uniquely labelled', () => {
  for (const [id, steps] of Object.entries(JOURNEYS)) {
    for (const s of steps) {
      assert.equal(typeof s.char, 'string', `${id}: "${s.label}" names its character with something other than a string`);
      assert.ok(s.char.startsWith('Char'), `${id}: "${s.label}" has no character`);
      assert.ok(s.label.length > 0 && s.label.length <= 24, `${id}: label "${s.label}" is too long for the rail`);
    }
    const labels = steps.map((s) => s.label);
    assert.equal(new Set(labels).size, labels.length, `${id} repeats a step label`);
  }
});

test('every character used by a journey is exported by characters.jsx', () => {
  const chars = readFileSync(join(root, 'components', 'site', 'characters.jsx'), 'utf8');
  const exported = new Set([...chars.matchAll(/export function (Char\w+)/g)].map(([, n]) => n));
  for (const [id, steps] of Object.entries(JOURNEYS)) {
    for (const s of steps) assert.ok(exported.has(s.char), `journey "${id}" uses ${s.char}, which characters.jsx does not export`);
  }
});

test('journeys.js is plain data — it imports nothing', () => {
  const source = readFileSync(join(root, 'data', 'journeys.js'), 'utf8');
  assert.doesNotMatch(source, /^\s*import\b/m, 'journeys.js imports something again; it has to load in plain Node');
});
