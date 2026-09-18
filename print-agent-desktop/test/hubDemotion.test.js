// print-agent-desktop/test/hubDemotion.test.js
//
// IMPORTANT #6 — a demoted hub stopped draining and never said it was holding takings.
//
// On `not-hub`, lifecycle.js deleted the snapshot, cleared the refresh interval and
// SKIPPED the drain; agent.js's `hub:role` demotion had the same shape. If the owner
// moved the role (or the flag or the plan changed) while undrained ops sat in
// `oplog.jsonl`, nothing drained them and nothing counted or reported them. The shift's
// takings were on a machine nobody was looking at, and `HubRecovery` was the only way
// back with nothing pointing an owner at it.
//
// Now: drain FIRST while the cloud may still take it; if it cannot, keep the log and
// report "holding N undrained ops" through the channel the agent already has.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startHub, stopHub, standDown, isHubRunning } from '../src/hub/lifecycle.js';
import { createOpLog, readOpLogHoldings } from '../src/hub/opLog.js';
import { sendHello } from '../src/agent.js';

let dir;
const op = (id) => ({ clientOpId: id, opType: 'create_order', ref: `A-${id}`, deviceId: 'd1', payload: { items: [] } });

/** Put `n` undrained ops on disk before the hub starts, as a previous shift would have. */
function seedOpLog(n) {
  const log = createOpLog({ dir });
  for (let i = 1; i <= n; i += 1) log.append(op(`c${i}`));
  log.close();
}

describe('hub demotion — the takings are not abandoned', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-demote-')); });
  afterEach(async () => { await stopHub(); fs.rmSync(dir, { recursive: true, force: true }); });

  test('losing the role drains BEFORE standing down, not instead of it', async () => {
    seedOpLog(2);
    const order = [];
    await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => ({ error: 'not-hub' }),
      drainOpLogImpl: async ({ opLog }) => {
        order.push('drain');
        opLog.markDrained(opLog.pendingDrain().map((e) => e.clientOpId));
        return { drained: 2, failed: 0, deadLettered: 0, skipped: false };
      },
      deleteSnapshotImpl: () => order.push('delete-snapshot'),
      onRoleLost: () => order.push('stand-down'),
    });
    await new Promise((r) => setTimeout(r, 50));

    assert.deepEqual(order, ['drain', 'delete-snapshot', 'stand-down'],
      'the drain must run while this machine is still up and still holds the log');
    assert.equal(readOpLogHoldings({ dir }).undrained, 0);
  });

  test('a demotion the cloud will not take keeps the op-log and keeps counting it', async () => {
    seedOpLog(2);
    await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => ({ error: 'not-hub' }),
      // The realistic case: the cloud has ALREADY re-designated, so hub-replay 403s.
      drainOpLogImpl: async () => ({ drained: 0, failed: 0, deadLettered: 0, skipped: true }),
      deleteSnapshotImpl: () => {},
      onRoleLost: () => {},
    });
    await new Promise((r) => setTimeout(r, 50));

    assert.ok(fs.existsSync(path.join(dir, 'oplog.jsonl')),
      'the op-log is the shift\'s takings — losing the role must never delete it');
    assert.equal(readOpLogHoldings({ dir }).undrained, 2,
      'the count has to survive, or nobody can be told what this machine is holding');
  });

  test('standDown() drains what it holds and only then stops serving', async () => {
    seedOpLog(1);
    let drains = 0;
    await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => ({ version: 's1', skipped: true }),
      drainOpLogImpl: async () => { drains += 1; return { drained: 0, failed: 0, deadLettered: 0, skipped: true }; },
    });
    await new Promise((r) => setTimeout(r, 50));
    const afterStart = drains;

    await standDown();
    assert.equal(drains, afterStart + 1, 'a role moved by the owner must still try to deliver first');
    assert.equal(isHubRunning(), false);
    assert.equal(readOpLogHoldings({ dir }).undrained, 1);
  });

  test('standDown() on a machine that was never a hub is a harmless no-op', async () => {
    await assert.doesNotReject(() => standDown());
    assert.equal(isHubRunning(), false);
  });
});

describe('agent — hello reports what the hub is holding', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-holding-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('an agent holding undrained ops says so on every hello', () => {
    seedOpLog(3);
    let payload = null;
    sendHello({ emit: (_e, p) => { payload = p; } }, 'agent-x', { bundleDir: dir });
    assert.equal(payload.undrainedOps, 3,
      'this is the ONLY channel that reaches an owner reading Settings while online');
    assert.equal(payload.deadLetteredOps, 0);
  });

  test('a plain print agent with no op-log reports zero, not undefined', () => {
    let payload = null;
    sendHello({ emit: (_e, p) => { payload = p; } }, 'agent-x', { bundleDir: dir });
    assert.equal(payload.undrainedOps, 0);
    assert.equal(payload.deadLetteredOps, 0);
  });

  test('refused ops are counted separately — they will never drain on their own', () => {
    const log = createOpLog({ dir });
    log.append(op('c1'));
    log.append(op('c2'));
    log.deadLetter([{ clientOpId: 'c1', error: 'missing staffId/staffRole' }]);
    log.close();

    let payload = null;
    sendHello({ emit: (_e, p) => { payload = p; } }, 'agent-x', { bundleDir: dir });
    assert.equal(payload.undrainedOps, 1);
    assert.equal(payload.deadLetteredOps, 1);
  });
});
