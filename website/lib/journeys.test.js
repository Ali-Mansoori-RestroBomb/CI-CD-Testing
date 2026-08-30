import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SHOTS } from '../scripts/capture/shots.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'public', 'frames', 'manifest.json'), 'utf8'));

// data/journeys.js imports .jsx components, which node --test cannot load. The
// declaration is what matters here, so it is read as source and checked
// structurally — enough to catch a journey drifting out of step with its shots,
// which is the failure this guards.
const source = readFileSync(join(root, 'data', 'journeys.js'), 'utf8');

function declaredSteps(sequenceId) {
  // Quotes are optional: keys with a dash have to be written as 'floor-m'.
  // Without this the phone twins matched nothing and were silently skipped,
  // which is the opposite of what this file is for.
  const block = source.match(new RegExp(`'?${sequenceId}'?:\\s*\\[([\\s\\S]*?)\\n\\s*\\]`));
  if (!block) return null;
  return [...block[1].matchAll(/\{\s*Char:\s*(\w+),\s*label:\s*'([^']+)'/g)]
    .map(([, Char, label]) => ({ Char, label }));
}

test('every declared journey matches its sequence step for step', () => {
  const sequences = new Set(SHOTS.map((s) => s.id.split('/')[0]));
  for (const id of sequences) {
    const steps = declaredSteps(id);
    if (!steps) continue; // no journey declared yet — the rail falls back to dots
    const frameCount = Object.keys(manifest.frames).filter((k) => k.startsWith(`${id}/`)).length;
    assert.equal(
      steps.length,
      frameCount,
      `journey "${id}" has ${steps.length} steps but ${frameCount} frames — the rail would fall back to dots`
    );
  }
});

test('journey steps are fully specified and uniquely labelled', () => {
  const sequences = new Set(SHOTS.map((s) => s.id.split('/')[0]));
  for (const id of sequences) {
    const steps = declaredSteps(id);
    if (!steps) continue;
    for (const s of steps) {
      assert.ok(s.Char.startsWith('Char'), `${id}: "${s.label}" has no character`);
      assert.ok(s.label.length > 0 && s.label.length <= 24, `${id}: label "${s.label}" is too long for the rail`);
    }
    const labels = steps.map((s) => s.label);
    assert.equal(new Set(labels).size, labels.length, `${id} repeats a step label`);
  }
});

test('every character used by a journey is exported by characters.jsx', () => {
  const chars = readFileSync(join(root, 'components', 'site', 'characters.jsx'), 'utf8');
  const exported = new Set([...chars.matchAll(/export function (Char\w+)/g)].map(([, n]) => n));
  for (const [, name] of source.matchAll(/Char:\s*(\w+)/g)) {
    assert.ok(exported.has(name), `journeys.js uses ${name}, which characters.jsx does not export`);
  }
});
