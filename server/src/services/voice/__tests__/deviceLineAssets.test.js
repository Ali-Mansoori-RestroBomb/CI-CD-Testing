import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LINES } from '../lines.js';
import { deviceLineIds, lineTextHash, ASSETS_DIR } from '../deviceLines.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const assetsDir = join(HERE, '../../../../..', ASSETS_DIR);
const clips = () => readdirSync(assetsDir).filter((f) => f.endsWith('.wav')).map((f) => f.replace(/\.wav$/, ''));

// Contract C2. A `device` line is pre-rendered once and bundled into the APK, so
// a line named after the recording session cannot ship in that build. These two
// assertions are what make that a build failure instead of silence in an earpiece.
describe('device lines <-> bundled clips (C2)', () => {
  it('every device line has a bundled clip', () => {
    const missing = deviceLineIds().filter((id) => !existsSync(join(assetsDir, `${id}.wav`)));
    assert.deepEqual(missing, [], `no bundled clip for: ${missing.join(', ')}`);
  });

  it('every bundled clip belongs to a device line — no orphans left by a rename', () => {
    const known = new Set(deviceLineIds());
    const orphans = clips().filter((id) => !known.has(id));
    assert.deepEqual(orphans, [], `clip with no device line: ${orphans.join(', ')}`);
  });

  it('a non-device line never gets a clip — that is what would make it silently free', () => {
    const shipped = new Set(clips());
    const wrong = Object.keys(LINES).filter((id) => shipped.has(id) && !deviceLineIds().includes(id));
    assert.deepEqual(wrong, []);
  });
});

describe('clip provenance (manifest)', () => {
  const manifestPath = join(assetsDir, 'manifest.json');

  it('records which provider rendered the clips, so "is this Bulbul?" is answerable', () => {
    assert.ok(existsSync(manifestPath), 'assets/lines/manifest.json missing — run render-chotu-lines.js');
    const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.ok(m.provider, 'manifest.provider required');
    assert.ok(m.renderedAt, 'manifest.renderedAt required');
    assert.ok(m.lines && typeof m.lines === 'object', 'manifest.lines required');
  });

  // The drift this catches: someone edits a line's wording, nobody re-renders, and
  // the device keeps saying last month's sentence forever. Nothing else would notice.
  it('every clip was rendered from the wording the code has now', () => {
    const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const stale = deviceLineIds().filter((id) => m.lines[id]?.textHash !== lineTextHash(id));
    assert.deepEqual(stale, [], `clip text is stale, re-render: ${stale.join(', ')}`);
  });
});
