// print-agent-desktop/test/hubSnapshotRefresh.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startHub, stopHub } from '../src/hub/lifecycle.js';

let dir;

describe('hub lifecycle — snapshot refresh', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-refresh-')); });
  afterEach(async () => { await stopHub(); fs.rmSync(dir, { recursive: true, force: true }); });

  test('a successful start refreshes the snapshot as well as the bundle', async () => {
    let bundleCalls = 0;
    let snapshotCalls = 0;
    await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => { bundleCalls += 1; return { version: 'b1', skipped: true }; },
      syncSnapshotImpl: async () => { snapshotCalls += 1; return { version: 's1', skipped: true }; },
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(bundleCalls, 1);
    assert.equal(snapshotCalls, 1, 'the snapshot must refresh too, or the hub serves a stale shop');
  });

  test('a snapshot failure does not stop the hub serving the page', async () => {
    const hub = await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => { throw new Error('boom'); },
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(hub, 'the hub must still be running');
  });

  test('losing the hub role stops the hub rather than retrying for ever', async () => {
    let stopped = false;
    await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => ({ error: 'not-hub' }),
      onRoleLost: () => { stopped = true; },
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(stopped, true);
  });
});
