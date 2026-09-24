// print-agent-desktop/test/snapshotStore.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncSnapshot, readSnapshot, deleteSnapshot } from '../src/hub/snapshotStore.js';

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
      fetchImpl: async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); },
    });
    assert.equal(res.error, 'dns-failed');
    assert.equal(readSnapshot(dir).version, 'v1');
  });

  test('a 403 is reported distinctly — this device is no longer the hub, and the prior snapshot is untouched', async () => {
    // Seed a prior snapshot first — unlike the 'unreachable' test above, the original
    // version of this test never proved a 403 actually leaves an existing snapshot
    // alone, only that it reports the right error code.
    await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(SNAP) });
    const res = await syncSnapshot({
      serverUrl: 'https://x', agentToken: 't', dir,
      fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ error: 'nope' }) }),
    });
    assert.equal(res.error, 'not-hub');
    assert.equal(readSnapshot(dir).version, 'v1', 'a 403 must not disturb the snapshot already on disk');
  });

  test('a malformed snapshot is refused rather than stored', async () => {
    for (const bad of [
      null,
      {},
      { version: 'v2' },
      { version: 'v2', staff: 'nope' },
      // present but not an array, of the field the shape check must also cover
      { version: 'v2', restaurant: {}, categories: 'nope', menuItems: [], tables: [], staff: [] },
    ]) {
      const res = await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(bad) });
      assert.equal(res.error, 'bad-snapshot', `must refuse ${JSON.stringify(bad)}`);
    }
    assert.equal(readSnapshot(dir), null);
  });

  test('a 200 with a non-JSON body (HTML error page, captive portal) is refused as bad-snapshot, not unreachable', async () => {
    const res = await syncSnapshot({
      serverUrl: 'https://x', agentToken: 't', dir,
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } }),
    });
    assert.equal(res.error, 'bad-snapshot');
    assert.equal(readSnapshot(dir), null);
  });

  test('a write interrupted mid-way never leaves a half-parsed snapshot', () => {
    // The file is written to a temp name and renamed, so a reader either sees the
    // whole previous snapshot or the whole new one, never a truncated JSON document.
    fs.writeFileSync(path.join(dir, 'snapshot.json.tmp'), '{"version":"partial"');
    assert.equal(readSnapshot(dir), null);
  });

  test('a write failure (e.g. Windows EPERM/EBUSY, simulated here via a locked dir) is reported rather than rejecting', async () => {
    // Establish a real snapshot first, so the second call actually has a new version
    // to write (an unchanged version would skip and never touch the filesystem).
    await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(SNAP) });

    fs.chmodSync(dir, 0o500); // no write permission — writeFileSync into dir will fail
    let res;
    try {
      res = await syncSnapshot({
        serverUrl: 'https://x', agentToken: 't', dir,
        fetchImpl: ok({ ...SNAP, version: 'v2' }),
      });
    } finally {
      fs.chmodSync(dir, 0o700); // restore write access so afterEach can clean up
    }

    assert.equal(res.error, 'write-failed');
    assert.equal(readSnapshot(dir).version, 'v1', 'a failed write must leave the previous snapshot intact');
  });

  test('deleteSnapshot removes a stored snapshot — readSnapshot sees nothing afterwards', async () => {
    await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(SNAP) });
    assert.ok(readSnapshot(dir), 'sanity: the snapshot must exist before deleting it');
    deleteSnapshot(dir);
    assert.equal(readSnapshot(dir), null);
    assert.ok(!fs.existsSync(path.join(dir, 'snapshot.json')));
  });

  test('deleteSnapshot on a directory with nothing to delete is a safe no-op', () => {
    assert.doesNotThrow(() => deleteSnapshot(dir));
  });

  test('overlapping syncs never corrupt the store or throw, even without a caller-side lock', async () => {
    // Nothing in this module serialises concurrent calls (lifecycle.js is expected to
    // do that) — but this module must still be safe if a caller forgets to. Two calls
    // race for the same dir; both must settle (not reject) and the file left behind
    // must be one whole, valid snapshot — never a mix of the two, never absent.
    const resA = syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok({ ...SNAP, version: 'vA' }) });
    const resB = syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok({ ...SNAP, version: 'vB' }) });

    const [a, b] = await Promise.all([resA, resB]);
    assert.equal(a.error, undefined, 'a concurrent sync must not fail because another sync is also running');
    assert.equal(b.error, undefined);

    const final = readSnapshot(dir);
    assert.ok(final, 'the store must hold a complete, parseable snapshot after both calls settle');
    assert.ok(['vA', 'vB'].includes(final.version), 'the surviving snapshot must be wholly one call\'s body, never a mix');
  });
});
