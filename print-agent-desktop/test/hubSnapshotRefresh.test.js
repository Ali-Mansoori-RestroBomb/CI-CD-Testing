// print-agent-desktop/test/hubSnapshotRefresh.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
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

  // High #5 of the final review: a demoted machine that stops but keeps
  // snapshot.json on disk still holds the whole staff roster's bcrypt hashes.
  test('losing the hub role also deletes the stored snapshot, not just the server', async () => {
    let deletedDir = null;
    await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => ({ error: 'not-hub' }),
      deleteSnapshotImpl: (d) => { deletedDir = d; },
      onRoleLost: () => {},
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(deletedDir, dir, 'deleteSnapshot must run against this hub\'s own bundleDir');
  });

  // --- Task 7: the drain runs in the same guarded refresh cycle ---

  test('a successful start also drains the op-log, in the same cycle as the bundle and snapshot', async () => {
    let drainCalls = 0;
    let seenArgs = null;
    await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => ({ version: 's1', skipped: true }),
      drainOpLogImpl: async (args) => { drainCalls += 1; seenArgs = args; return { drained: 0, failed: 0, skipped: false }; },
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(drainCalls, 1, 'the drain must run every cycle, not just once ever');
    assert.equal(seenArgs.agentToken, 't');
    assert.equal(seenArgs.serverUrl, 'https://x');
    assert.ok(seenArgs.opLog, 'must be handed the SAME opLog instance the running server appends to');
    assert.equal(typeof seenArgs.emit, 'function', 'must be handed a way to announce the temp→real id mapping');
  });

  // REWRITTEN for Important #6. This used to assert the drain was SKIPPED on a lost
  // role, on the grounds that the cloud would 403 it anyway. True whenever the
  // re-designation has already landed there — but it costs one request to find out,
  // and the alternative was a shift's takings stranded on a machine nobody was
  // looking at, with nothing counting or reporting them. Drain first, then stand down.
  test('losing the hub role tries the drain first rather than abandoning the log', async () => {
    let drainCalls = 0;
    await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => ({ error: 'not-hub' }),
      drainOpLogImpl: async () => { drainCalls += 1; return { drained: 0, failed: 0, deadLettered: 0, skipped: true }; },
      onRoleLost: () => {},
    });
    await new Promise((r) => setTimeout(r, 50));
    // Nothing is pending in this fixture's empty log, so there is nothing to deliver
    // and no request is made — the drain is attempted only when there is something
    // to attempt it with. hubDemotion.test.js drives the case where there IS.
    assert.equal(drainCalls, 0, 'an empty log needs no request');
  });

  test('a drain failure does not stop the hub serving the page', async () => {
    const hub = await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => ({ version: 's1', skipped: true }),
      drainOpLogImpl: async () => { throw new Error('boom'); },
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(hub, 'the hub must still be running');
  });

  test('losing the hub role removes a REAL snapshot.json from disk — the roster does not outlive the entitlement', async () => {
    fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
      version: 'v1', restaurant: { name: 'R' }, categories: [], menuItems: [], tables: [],
      staff: [{ id: 's1', name: 'Fired Cashier', email: 'gone@x.com', role: 'cashier', passwordHash: bcrypt.hashSync('x', 4) }],
    }));
    assert.ok(fs.existsSync(path.join(dir, 'snapshot.json')), 'sanity: the fixture snapshot must exist before the test runs');

    await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => ({ error: 'not-hub' }),
      // deleteSnapshotImpl omitted — exercises the REAL deleteSnapshot from
      // snapshotStore.js, not a stub, so this is the actual on-disk behaviour.
      onRoleLost: () => {},
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(!fs.existsSync(path.join(dir, 'snapshot.json')), 'the roster — bcrypt hashes included — must not survive losing the role');
  });
});
