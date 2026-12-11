import { test, describe, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handlePrintJob, startHeartbeat, stopHeartbeat, applyHubRole, sendHello } from '../src/agent.js';
import { deleteSnapshot as realDeleteSnapshot } from '../src/hub/snapshotStore.js';
import { getAppDir } from '../src/config.js';

describe('agent — handlePrintJob', () => {
  test('routes by printerKey, emits print:ack with status=ok on success', async () => {
    let acked = null;
    const socket = {
      emit: (event, payload) => { if (event === 'print:ack') acked = payload; },
    };
    let routed = null;
    const fakeRoute = async ({ printerKey, escposBytes }) => {
      routed = { printerKey, length: escposBytes.length };
    };
    await handlePrintJob(socket, {
      jobId: 'job-1',
      printerKey: 'kot',
      payload: Buffer.from('hello').toString('base64'),
      label: 'Test KOT',
    }, { agentId: 'agent-test', route: fakeRoute });
    assert.equal(routed.printerKey, 'kot');
    assert.equal(routed.length, 5);
    assert.equal(acked.jobId, 'job-1');
    assert.equal(acked.status, 'ok');
    assert.equal(acked.agentId, 'agent-test');
  });

  test('emits print:ack with status=fail on driver error', async () => {
    let acked = null;
    const socket = {
      emit: (event, payload) => { if (event === 'print:ack') acked = payload; },
    };
    const fakeRoute = async () => { throw new Error('printer offline'); };
    await handlePrintJob(socket, {
      jobId: 'job-2', printerKey: 'bill', payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'agent-test', route: fakeRoute });
    assert.equal(acked.status, 'fail');
    assert.equal(acked.error, 'printer offline');
    assert.equal(acked.jobId, 'job-2');
  });

  test('defaults printerKey to "bill" when missing', async () => {
    let routed = null;
    const socket = { emit: () => {} };
    const fakeRoute = async ({ printerKey }) => { routed = printerKey; };
    await handlePrintJob(socket, {
      jobId: 'job-3', payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'a', route: fakeRoute });
    assert.equal(routed, 'bill');
  });

  test('passes the job type through so the router can pick the right fallback', async () => {
    // Without the type a KOT for an unconfigured station would fall back to the
    // BILL printer — the ticket would print at the counter, not the kitchen.
    let routed = null;
    const socket = { emit: () => {} };
    const fakeRoute = async (job) => { routed = job; };
    await handlePrintJob(socket, {
      jobId: 'job-4', printerKey: 'kot-tandoor', type: 'kot',
      payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'a', route: fakeRoute });
    assert.equal(routed.type, 'kot');
  });

  test('a rerouted job still acks ok, and says where it actually printed', async () => {
    // It DID print — failing the job would be a lie and would hide the ticket. The
    // reroute rides along so the server can tell the owner their mapping is stale.
    let acked = null;
    const socket = { emit: (event, payload) => { if (event === 'print:ack') acked = payload; } };
    const fakeRoute = async () => ({ printerKey: 'kot', requestedKey: 'kot-tandoor', rerouted: true });
    await handlePrintJob(socket, {
      jobId: 'job-5', printerKey: 'kot-tandoor', type: 'kot',
      payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'a', route: fakeRoute });
    assert.equal(acked.status, 'ok');
    assert.equal(acked.rerouted, true);
    assert.equal(acked.printedOnKey, 'kot');
  });

  test('a normally-routed job carries no reroute noise', async () => {
    let acked = null;
    const socket = { emit: (event, payload) => { if (event === 'print:ack') acked = payload; } };
    const fakeRoute = async () => ({ printerKey: 'kot', requestedKey: 'kot', rerouted: false });
    await handlePrintJob(socket, {
      jobId: 'job-6', printerKey: 'kot', payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'a', route: fakeRoute });
    assert.equal(acked.status, 'ok');
    assert.equal(acked.rerouted, undefined);
  });
});

describe('agent — heartbeat keeps lastSeenAt fresh', () => {
  afterEach(() => {
    stopHeartbeat();
    mock.timers.reset();
  });

  test('re-sends hello every interval until stopped (prevents false "offline")', () => {
    mock.timers.enable({ apis: ['setInterval'] });
    const sent = [];
    const send = (s, id) => sent.push(id);

    startHeartbeat({}, 'agent-x', { intervalMs: 30000, send });
    assert.equal(sent.length, 0, 'heartbeat arms a timer, does not send immediately');

    mock.timers.tick(30000);
    mock.timers.tick(30000);
    mock.timers.tick(30000);
    assert.equal(sent.length, 3, 'sends one hello per interval');
    assert.deepEqual(sent, ['agent-x', 'agent-x', 'agent-x']);

    stopHeartbeat();
    mock.timers.tick(30000);
    assert.equal(sent.length, 3, 'no further hellos after stop');
  });

  test('arming twice does not stack duplicate timers (reconnect-safe)', () => {
    mock.timers.enable({ apis: ['setInterval'] });
    const sent = [];
    const send = (s, id) => sent.push(id);

    startHeartbeat({}, 'a', { intervalMs: 30000, send });
    startHeartbeat({}, 'a', { intervalMs: 30000, send });

    mock.timers.tick(30000);
    assert.equal(sent.length, 1, 'only the most recent timer fires, not both');
  });
});

describe('agent — sendHello reports the snapshot it is holding', () => {
  // What GET /restaurants/me/hub (hubDesignation.controller.js) shows an owner
  // checking Settings while online depends entirely on this payload reaching the
  // server — see agentLanAddresses.test.js for the receiving side.
  let dir;
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = undefined; });

  test('reports the real snapshot version and generatedAt when one is on disk', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-agent-hello-'));
    fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
      version: 'snap-9', generatedAt: '2026-09-02T00:00:00.000Z',
      restaurant: {}, categories: [], menuItems: [], tables: [], staff: [],
    }));
    let emitted = null;
    const socket = { emit: (event, payload) => { if (event === 'agent:hello') emitted = payload; } };
    sendHello(socket, 'agent-x', { bundleDir: dir });
    assert.equal(emitted.snapshotVersion, 'snap-9');
    assert.equal(emitted.snapshotAt, '2026-09-02T00:00:00.000Z');
  });

  test('reports the bundle version it can actually SERVE, read from the VERSION file', () => {
    // Read off disk, not remembered in memory: a hub that was wiped, or whose swap was
    // interrupted, must report what it really holds. Anything else re-creates the blind
    // spot this field exists to close.
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-agent-hello-bundle-'));
    fs.writeFileSync(path.join(dir, 'VERSION'), '1b7d090627d8af20\n');
    let emitted = null;
    const socket = { emit: (event, payload) => { if (event === 'agent:hello') emitted = payload; } };
    sendHello(socket, 'agent-x', { bundleDir: dir });
    assert.equal(emitted.bundleVersion, '1b7d090627d8af20');
  });

  test('reports bundleVersion null when it holds NO dashboard — the state that must be visible', () => {
    // A hub in this state cannot serve a page during an outage. Reporting null is what
    // turns that from invisible into a warning on the owner's device list.
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-agent-hello-nobundle-'));
    let emitted = null;
    const socket = { emit: (event, payload) => { if (event === 'agent:hello') emitted = payload; } };
    sendHello(socket, 'agent-x', { bundleDir: dir });
    assert.equal(emitted.bundleVersion, null);
  });

  test('reports null/null when there is no snapshot yet — never a stale or fabricated value', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-agent-hello-empty-'));
    let emitted = null;
    const socket = { emit: (event, payload) => { if (event === 'agent:hello') emitted = payload; } };
    sendHello(socket, 'agent-x', { bundleDir: dir });
    assert.equal(emitted.snapshotVersion, null);
    assert.equal(emitted.snapshotAt, null);
  });

  test('still reports agentId/version/lanAddresses alongside the new fields — this is an addition, not a replacement', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-agent-hello-full-'));
    let emitted = null;
    const socket = { emit: (event, payload) => { if (event === 'agent:hello') emitted = payload; } };
    sendHello(socket, 'agent-full', { bundleDir: dir });
    assert.equal(emitted.agentId, 'agent-full');
    assert.ok(typeof emitted.version === 'string' && emitted.version.length > 0);
    assert.ok(Array.isArray(emitted.lanAddresses));
  });
});

describe('agent — applyHubRole', () => {
  // Server sends this on every agent:hello, including the 30s heartbeat re-send —
  // so these deps get exercised twice a minute, forever, for every agent.
  const baseConfig = (hub) => ({ agentToken: 'tok', serverUrl: 'http://x', hub });

  test('does not throw when writeConfig fails — a transient EPERM/EBUSY must never kill the agent process', () => {
    const deps = {
      readConfig: () => baseConfig({ enabled: false, port: 7180 }),
      writeConfig: () => { throw new Error('EPERM: operation not permitted'); },
      start: () => { throw new Error('start must not be reached if writeConfig throws first'); },
      stop: () => {},
      isRunning: () => false,
    };
    assert.doesNotThrow(() => applyHubRole({ enabled: true, port: 7180 }, deps));
  });

  test('does not throw when start() itself throws (e.g. a synchronous bind error)', () => {
    const deps = {
      readConfig: () => baseConfig({ enabled: false, port: 7180 }),
      writeConfig: () => {},
      start: () => { throw new Error('bind failed'); },
      stop: () => {},
      isRunning: () => false,
    };
    assert.doesNotThrow(() => applyHubRole({ enabled: true, port: 7180 }, deps));
  });

  test('a repeated identical enabled role, with the hub already running, restarts nothing', () => {
    // This is the defect with the widest blast radius: every agent gets this same
    // payload on every 30s heartbeat, whether or not anything changed.
    let writeCalls = 0, startCalls = 0, stopCalls = 0;
    const deps = {
      readConfig: () => baseConfig({ enabled: true, port: 7180 }),
      writeConfig: () => { writeCalls += 1; },
      start: () => { startCalls += 1; },
      stop: () => { stopCalls += 1; },
      isRunning: () => true,
    };
    applyHubRole({ enabled: true, port: 7180 }, deps);
    assert.equal(writeCalls, 0, 'unchanged role must not write config');
    assert.equal(startCalls, 0, 'unchanged role with a running hub must not restart it');
    assert.equal(stopCalls, 0, 'unchanged role must not touch a running hub at all');
  });

  test('a repeated identical disabled role, with no hub running, is also a no-op', () => {
    let writeCalls = 0, startCalls = 0, stopCalls = 0;
    const deps = {
      readConfig: () => baseConfig({ enabled: false, port: 7180 }),
      writeConfig: () => { writeCalls += 1; },
      start: () => { startCalls += 1; },
      stop: () => { stopCalls += 1; },
      isRunning: () => false,
    };
    applyHubRole({ enabled: false, port: 7180 }, deps);
    assert.equal(writeCalls, 0);
    assert.equal(startCalls, 0);
    assert.equal(stopCalls, 0);
  });

  test('an actual enable transition writes config and starts the hub', () => {
    let written = null, startArgs = null;
    const deps = {
      readConfig: () => baseConfig({ enabled: false, port: 7180 }),
      writeConfig: (u) => { written = u; },
      start: (args) => { startArgs = args; },
      stop: () => {},
      isRunning: () => false,
    };
    applyHubRole({ enabled: true, port: 7180 }, deps);
    assert.equal(written.hub.enabled, true);
    assert.equal(startArgs.port, 7180);
  });

  test('an actual disable transition writes config and stops the hub, never starts it', () => {
    let stopCalls = 0, startCalls = 0, written = null;
    const deps = {
      readConfig: () => baseConfig({ enabled: true, port: 7180 }),
      writeConfig: (u) => { written = u; },
      start: () => { startCalls += 1; },
      stop: () => { stopCalls += 1; },
      isRunning: () => true,
    };
    applyHubRole({ enabled: false }, deps);
    assert.equal(written.hub.enabled, false);
    assert.equal(stopCalls, 1);
    assert.equal(startCalls, 0);
  });

  // High #5, corrected by the second review pass: the server re-emits hub:role on
  // EVERY agent:hello — including the 30s heartbeat re-send, not just reconnects —
  // so THIS branch, not the snapshot endpoint's own 403 (see hubSnapshotRefresh.test.js),
  // is the demotion path that actually fires for an owner moving the hub role, the
  // offlineHub flag going off, or the plan dropping offlineMode. Without deleting here,
  // the previous fix (lifecycle.js's syncSnapshot 403 branch) is live but nearly
  // unreachable: stop() cancels the hourly refresh timer, so syncSnapshot can never
  // even run again to return 'not-hub' on this machine.
  test('an actual disable transition also deletes the stored snapshot, not just stopping the hub', () => {
    let deleteCalls = 0, deletedDir = null;
    const deps = {
      readConfig: () => baseConfig({ enabled: true, port: 7180 }),
      writeConfig: () => {},
      start: () => { throw new Error('start must not run on a disable transition'); },
      stop: () => {},
      isRunning: () => true,
      deleteSnapshot: (dir) => { deleteCalls += 1; deletedDir = dir; },
    };
    applyHubRole({ enabled: false }, deps);
    assert.equal(deleteCalls, 1, 'losing the role must delete the snapshot exactly once');
    assert.equal(deletedDir, path.join(getAppDir(), 'bundle'), 'must delete from the same bundleDir the hub itself uses');
  });

  test('an actual disable transition removes a REAL snapshot.json from disk — the fired cashier\'s hash does not survive', () => {
    // Exercises the REAL deleteSnapshot from snapshotStore.js (not a mock),
    // redirected at this test's own temp dir — applyHubRole always resolves ITS
    // OWN bundleDir via getAppDir() internally (asserted above), so this is the
    // hermetic way to prove the real function, wired through this exact branch,
    // actually removes a file from disk. This is the same shape of check the
    // reviewer drove live against a real hub.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-agent-demote-'));
    try {
      fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
        version: 'v1', restaurant: { name: 'Drive Test Cafe' }, categories: [], menuItems: [], tables: [],
        staff: [{ id: 's1', email: 'cashier@drive.test', role: 'cashier', passwordHash: '$2a$08$xyxRr...' }],
      }));
      assert.ok(fs.existsSync(path.join(dir, 'snapshot.json')), 'sanity: the fixture snapshot must exist before the test runs');

      const deps = {
        readConfig: () => baseConfig({ enabled: true, port: 7180 }),
        writeConfig: () => {},
        start: () => { throw new Error('start must not run on a disable transition'); },
        stop: () => {},
        isRunning: () => true,
        deleteSnapshot: () => realDeleteSnapshot(dir),
      };
      applyHubRole({ enabled: false }, deps);

      assert.ok(!fs.existsSync(path.join(dir, 'snapshot.json')), 'the socket demotion path must remove the roster from disk, not just stop the server');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('an enable transition never touches deleteSnapshot — only losing the role does', () => {
    let deleteCalls = 0;
    const deps = {
      readConfig: () => baseConfig({ enabled: false, port: 7180 }),
      writeConfig: () => {},
      start: () => {},
      stop: () => { throw new Error('stop must not run on an enable transition'); },
      isRunning: () => false,
      deleteSnapshot: () => { deleteCalls += 1; },
    };
    applyHubRole({ enabled: true, port: 7180 }, deps);
    assert.equal(deleteCalls, 0);
  });

  test('a port change on an already-enabled, already-running hub still restarts it', () => {
    let startArgs = null, writeCalls = 0;
    const deps = {
      readConfig: () => baseConfig({ enabled: true, port: 7180 }),
      writeConfig: () => { writeCalls += 1; },
      start: (args) => { startArgs = args; },
      stop: () => {},
      isRunning: () => true,
    };
    applyHubRole({ enabled: true, port: 9999 }, deps);
    assert.equal(writeCalls, 1, 'a real port change must still persist');
    assert.equal(startArgs.port, 9999, 'and still apply the new port');
  });

  test('enabled unchanged but the hub is not actually running (e.g. a previous bind failed) retries start rather than skipping forever', () => {
    let startCalls = 0;
    const deps = {
      readConfig: () => baseConfig({ enabled: true, port: 7180 }),
      writeConfig: () => {},
      start: () => { startCalls += 1; },
      stop: () => {},
      isRunning: () => false,
    };
    applyHubRole({ enabled: true, port: 7180 }, deps);
    assert.equal(startCalls, 1, 'a hub that should be running but is not must still be retried, not skipped forever');
  });
});
