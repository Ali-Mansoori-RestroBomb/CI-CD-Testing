// print-agent-desktop/test/hubLifecycle.test.js
//
// Covers the module-level start/stop pair directly, rather than driving
// launchAgent() (which pulls in the system tray, instance lock, and sockets — not
// practical to run headless in a test). startHub()/stopHub() are the exact functions
// main.js calls on every launchAgent() re-entry (settings save) and on shutdown().
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startHub, stopHub, isHubRunning } from '../src/hub/lifecycle.js';

function seedBundle(dir) {
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
  fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
}

describe('hub lifecycle (re-entrant start/stop)', () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hublife-'));
    seedBundle(dir);
  });

  afterEach(async () => {
    stopHub();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('a hung sync does not wedge the hub for ever — stopHub releases the guard', async () => {
    // Jalaram, 2026-09-04. `syncInFlight` is cleared in refresh()'s `.finally`, which a
    // HUNG fetch never reaches, so every later refresh was skipped with "sync already
    // in flight". Re-designating the hub did not help: stopHub() closed the server but
    // left the flag set, so the restart's own first refresh was skipped too, and only
    // restarting the agent process recovered it.
    //
    // NOTE the deliberate lack of `await` on the first startHub: it resolves only once
    // its first refresh settles, and this one never does — awaiting it would hang the
    // suite rather than test it. That mistake is the whole reason this comment exists.
    let hungCalls = 0;
    const hung = () => { hungCalls += 1; return new Promise(() => {}); };

    const neverSettles = startHub({
      port: 0, bundleDir: dir, agentToken: 'a', serverUrl: 'http://example.invalid',
      syncBundleImpl: hung,
      syncSnapshotImpl: async () => ({ version: 'v1' }),
      drainOpLogImpl: async () => ({ drained: 0 }),
    });
    neverSettles.catch(() => {}); // it cannot settle; do not leave it unhandled
    await new Promise((r) => setTimeout(r, 50)); // let the bind + first refresh start
    assert.equal(hungCalls, 1, 'the first refresh should have started');

    stopHub(); // the operator stands the hub down — the remote recovery lever

    let secondCalls = 0;
    await startHub({
      port: 0, bundleDir: dir, agentToken: 'a', serverUrl: 'http://example.invalid',
      syncBundleImpl: async () => { secondCalls += 1; return { version: 'v2', downloaded: 1 }; },
      syncSnapshotImpl: async () => ({ version: 'v1' }),
      drainOpLogImpl: async () => ({ drained: 0 }),
    });

    assert.equal(secondCalls, 1, 'the restart must run its own refresh, not skip it as already in flight');
  });

  test('binds and refreshes exactly once immediately on a clean start', async () => {
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return { ok: false }; };

    const status = await startHub({
      port: 0, bundleDir: dir, agentToken: 'a', serverUrl: 'http://example.invalid',
      fetchImpl, intervalMs: 20,
    });

    assert.equal(status.started, true);
    assert.equal(calls, 1);

    const res = await fetch(`http://127.0.0.1:${status.port}/__hub`);
    assert.equal(res.status, 200);
  });

  test('a re-entrant start closes the previous server rather than leaving it dangling', async () => {
    // Mirrors launchAgent() re-running on every settings save.
    const fetchImpl = async () => ({ ok: false });

    const first = await startHub({ port: 0, bundleDir: dir, agentToken: 'a', serverUrl: 'http://x', fetchImpl, intervalMs: 20 });
    assert.equal(first.started, true);

    const second = await startHub({ port: 0, bundleDir: dir, agentToken: 'a', serverUrl: 'http://x', fetchImpl, intervalMs: 20 });
    assert.equal(second.started, true);

    await assert.rejects(
      fetch(`http://127.0.0.1:${first.port}/__hub`),
      'the first server must be closed by the re-entrant start, not left bound',
    );
    // The second server is still live.
    assert.equal((await fetch(`http://127.0.0.1:${second.port}/__hub`)).status, 200);
  });

  test('a re-entrant start does not stack a second refresh interval on top of the first', async () => {
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return { ok: false }; };

    await startHub({ port: 0, bundleDir: dir, agentToken: 'a', serverUrl: 'http://x', fetchImpl, intervalMs: 20 });
    const second = await startHub({ port: 0, bundleDir: dir, agentToken: 'a', serverUrl: 'http://x', fetchImpl, intervalMs: 20 });
    assert.equal(second.started, true);

    // If the first interval had never been cleared (the bug this test guards
    // against), the two intervals firing side by side over this window would produce
    // roughly double the calls a single interval would. 130ms / 20ms is ~6 fires for
    // one live timer; two stacked timers would produce ~12.
    const before = calls;
    await new Promise((resolve) => setTimeout(resolve, 130));
    const fired = calls - before;
    assert.ok(fired >= 1, `expected the surviving interval to fire at least once, got ${fired}`);
    assert.ok(fired <= 9, `expected roughly one interval's worth of calls (~6), got ${fired} — looks like a leaked second timer`);
  });

  test('stopHub() clears the interval and closes the server', async () => {
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return { ok: false }; };

    const status = await startHub({ port: 0, bundleDir: dir, agentToken: 'a', serverUrl: 'http://x', fetchImpl, intervalMs: 15 });
    assert.equal(status.started, true);

    stopHub();

    await assert.rejects(fetch(`http://127.0.0.1:${status.port}/__hub`), 'server must be closed');

    const before = calls;
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(calls, before, 'no further refreshes should fire after stopHub()');
  });

  test('stopHub() is idempotent — safe to call when nothing is running', () => {
    assert.doesNotThrow(() => stopHub());
    assert.doesNotThrow(() => stopHub());
  });

  test('a failed bind schedules no refresh at all — printing must never inherit a leaked cadence', async () => {
    // Occupy a real port first so startHub()'s own bind is guaranteed to fail,
    // independent of startHub()'s internal stopHub()-on-entry (which only tears down
    // hub state startHub() itself owns, not an unrelated listener).
    const blocker = net.createServer();
    await new Promise((resolve, reject) => {
      blocker.listen(0, '0.0.0.0', resolve);
      blocker.on('error', reject);
    });
    const port = blocker.address().port;

    let calls = 0;
    const fetchImpl = async () => { calls += 1; return { ok: false }; };

    try {
      const status = await startHub({ port, bundleDir: dir, agentToken: 'a', serverUrl: 'http://x', fetchImpl, intervalMs: 15 });
      assert.equal(status.started, false);

      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(calls, 0, 'a failed bind must not schedule any refresh, immediate or interval');
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });

  test('isHubRunning() reflects the actual bound/unbound state — agent.js uses this to decide whether a re-asserted role needs to do anything', async () => {
    assert.equal(isHubRunning(), false, 'nothing started yet');

    const fetchImpl = async () => ({ ok: false });
    const status = await startHub({ port: 0, bundleDir: dir, agentToken: 'a', serverUrl: 'http://x', fetchImpl, intervalMs: 20 });
    assert.equal(status.started, true);
    assert.equal(isHubRunning(), true);

    stopHub();
    assert.equal(isHubRunning(), false);
  });

  test('a sync already in flight is not joined by a second one from the next interval tick (guards the staging-dir race bundleStore.js\'s header warns about)', async () => {
    let fetchCalls = 0;
    const body = 'hello-v2';
    const fileSha = crypto.createHash('sha256').update(body).digest('hex');
    const manifest = { version: 'v2', files: [{ path: 'index.html', sha256: fileSha, size: body.length }] };

    const fetchImpl = async (url) => {
      fetchCalls += 1;
      if (url.includes('/manifest')) return { ok: true, json: async () => manifest };
      // Slow enough that several fast interval ticks land while this file download is
      // still in flight — the exact window the non-reentrancy guard protects: a
      // second, re-entrant syncBundle() starting here would sweep this run's
      // staging/ out from under it, corrupting the bundle permanently (every later
      // sync short-circuits on the version match).
      await new Promise((resolve) => setTimeout(resolve, 80));
      return { ok: true, arrayBuffer: async () => new TextEncoder().encode(body).buffer };
    };

    const status = await startHub({
      port: 0, bundleDir: dir, agentToken: 'a', serverUrl: 'http://x',
      fetchImpl, intervalMs: 15,
    });

    assert.equal(status.started, true);
    // Only the ONE sync's fetches (1 manifest + 1 file) should have happened, despite
    // ~5 interval ticks (80ms sync / 15ms interval) firing while it was still in flight.
    assert.equal(fetchCalls, 2, 'a second, re-entrant sync must not have started while the first was still downloading');

    const res = await fetch(`http://127.0.0.1:${status.port}/__hub`);
    const body2 = await res.json();
    assert.equal(body2.bundleVersion, 'v2', 'the single completed sync must have landed cleanly, not been corrupted by an overlapping run');
  });
});
