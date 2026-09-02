// print-agent-desktop/test/bundleStore.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncBundle, readLocalVersion } from '../src/bundleStore.js';

let dir;
const MANIFEST = {
  version: 'v1abc',
  files: [
    // sha256 of "hello"
    { path: 'index.html', sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824', size: 5 },
  ],
};

const fakeFetch = (manifest, body = 'hello', log = []) => async (url) => {
  log.push(url);
  if (url.includes('/manifest')) return { ok: true, json: async () => manifest };
  return { ok: true, arrayBuffer: async () => new TextEncoder().encode(body).buffer };
};

describe('bundleStore — syncBundle', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubbundle-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('downloads every file and records the version', async () => {
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    assert.equal(res.version, 'v1abc');
    assert.equal(res.downloaded, 1);
    assert.equal(fs.readFileSync(path.join(dir, 'files', 'index.html'), 'utf8'), 'hello');
    assert.equal(readLocalVersion(dir), 'v1abc');
  });

  test('a second sync at the same version downloads nothing', async () => {
    await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    assert.equal(res.skipped, true);
    assert.equal(res.downloaded, 0);
  });

  test('a file whose hash does not match is rejected, and the version is NOT recorded', async () => {
    const res = await syncBundle({
      serverUrl: 'https://x', dir,
      fetchImpl: fakeFetch(MANIFEST, 'TAMPERED'),
    });
    assert.equal(res.error, 'hash-mismatch');
    assert.equal(readLocalVersion(dir), null, 'a half-written bundle must never look complete');
  });

  test('a manifest path that escapes the directory is refused', async () => {
    const evil = { version: 'v2', files: [{ path: '../../escape.js', sha256: 'x'.repeat(64), size: 1 }] };
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(evil) });
    assert.equal(res.error, 'bad-path');
    assert.ok(!fs.existsSync(path.join(dir, '..', '..', 'escape.js')));
  });

  test('an unreachable server leaves whatever was already there', async () => {
    await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    const res = await syncBundle({
      serverUrl: 'https://x', dir,
      fetchImpl: async () => { throw new Error('ENOTFOUND'); },
    });
    assert.equal(res.error, 'unreachable');
    assert.equal(readLocalVersion(dir), 'v1abc', 'the previous good bundle must survive');
  });
});
