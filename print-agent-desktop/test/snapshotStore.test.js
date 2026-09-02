// print-agent-desktop/test/snapshotStore.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncSnapshot, readSnapshot } from '../src/hub/snapshotStore.js';

let dir;
const SNAP = { version: 'v1', generatedAt: '2026-09-02T00:00:00.000Z', restaurant: { name: 'R' }, menuItems: [], tables: [], staff: [], categories: [] };
const ok = (body) => async () => ({ ok: true, status: 200, json: async () => body });

describe('snapshotStore', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-snap-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('stores a fetched snapshot and reads it back', async () => {
    const res = await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(SNAP) });
    assert.equal(res.version, 'v1');
    assert.equal(readSnapshot(dir).restaurant.name, 'R');
  });

  test('sends the agent token — the endpoint refuses without it', async () => {
    let seen = null;
    await syncSnapshot({
      serverUrl: 'https://x', agentToken: 'tok-abc', dir,
      fetchImpl: async (_u, opts) => { seen = opts?.headers; return { ok: true, status: 200, json: async () => SNAP }; },
    });
    assert.match(seen.Authorization, /^Bearer tok-abc$/);
  });

  test('an unchanged version is skipped without rewriting the file', async () => {
    await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(SNAP) });
    const before = fs.statSync(path.join(dir, 'snapshot.json')).mtimeMs;
    const res = await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(SNAP) });
    assert.equal(res.skipped, true);
    assert.equal(fs.statSync(path.join(dir, 'snapshot.json')).mtimeMs, before);
  });

  test('an unreachable server leaves the previous snapshot exactly as it was', async () => {
    await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(SNAP) });
    const res = await syncSnapshot({
      serverUrl: 'https://x', agentToken: 't', dir,
      fetchImpl: async () => { throw new Error('ENOTFOUND'); },
    });
    assert.equal(res.error, 'unreachable');
    assert.equal(readSnapshot(dir).version, 'v1');
  });

  test('a 403 is reported distinctly — this device is no longer the hub', async () => {
    const res = await syncSnapshot({
      serverUrl: 'https://x', agentToken: 't', dir,
      fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ error: 'nope' }) }),
    });
    assert.equal(res.error, 'not-hub');
  });

  test('a malformed snapshot is refused rather than stored', async () => {
    for (const bad of [null, {}, { version: 'v2' }, { version: 'v2', staff: 'nope' }]) {
      const res = await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(bad) });
      assert.equal(res.error, 'bad-snapshot', `must refuse ${JSON.stringify(bad)}`);
    }
    assert.equal(readSnapshot(dir), null);
  });

  test('a write interrupted mid-way never leaves a half-parsed snapshot', () => {
    // The file is written to a temp name and renamed, so a reader either sees the
    // whole previous snapshot or the whole new one, never a truncated JSON document.
    fs.writeFileSync(path.join(dir, 'snapshot.json.tmp'), '{"version":"partial"');
    assert.equal(readSnapshot(dir), null);
  });
});
