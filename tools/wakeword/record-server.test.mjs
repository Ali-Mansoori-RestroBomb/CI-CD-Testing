import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeWav } from './wav.mjs';
import { safeName, bucketDir, saveClip } from './record-server.mjs';

test('safeName strips unsafe chars', () => {
  assert.equal(safeName('pos suno/../x.wav'), 'pos_suno_x_wav');
});

test('bucketDir rejects unknown buckets', () => {
  assert.throws(() => bucketDir('/tmp/d', 'evil'));
  assert.equal(bucketDir('/tmp/d', 'positives'), '/tmp/d/real/positives');
});

test('saveClip validates 16 kHz mono and writes the file', () => {
  const root = mkdtempSync(join(tmpdir(), 'wake-'));
  try {
    const wav = encodeWav(new Float32Array(16000).fill(0.1), 16000);
    const p = saveClip({ dataRoot: root, bucket: 'positives', name: 'clip1', wavBytes: wav });
    assert.ok(existsSync(p));
    const bad = encodeWav(new Float32Array(8000), 8000); // wrong sample rate
    assert.throws(() => saveClip({ dataRoot: root, bucket: 'positives', name: 'bad', wavBytes: bad }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
