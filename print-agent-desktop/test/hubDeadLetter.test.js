// print-agent-desktop/test/hubDeadLetter.test.js
//
// IMPORTANT #5 — an op the cloud answers `status: 'error'` rode every future batch.
//
// `hubReplay.controller.js` returns `error` for an op that carries no
// staffId/staffRole — realistically, an `oplog.jsonl` that survived an agent upgrade
// from a build before stamping. `drain.js` marked an op drained only on
// applied/duplicate/terminal-failed, so `error` fell into the "leave it pending,
// retried next drain" branch and was re-sent for the life of the file. That is the
// same shape as the bug drain.js's own header says it exists to prevent.
//
// A validation refusal cannot be fixed by retrying, so it is terminal. It is
// dead-lettered to a sibling file beside the op-log — never deleted, because a
// refused op is still a real punch someone took money for — and counted so it is
// visible rather than silent.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOpLog } from '../src/hub/opLog.js';
import { drainOpLog } from '../src/hub/drain.js';

let dir, log;
const op = (id) => ({ clientOpId: id, opType: 'create_order', ref: `A-${id}`, deviceId: 'd1', payload: { items: [] } });
const okFetch = (results) => async () => ({ ok: true, status: 200, json: async () => ({ results }) });

/** Every batch the drain posted, as the parsed `ops` array. */
function recordingFetch(results) {
  const batches = [];
  const impl = async (_url, opts) => {
    batches.push(JSON.parse(opts.body).ops);
    return { ok: true, status: 200, json: async () => ({ results }) };
  };
  impl.batches = batches;
  return impl;
}

describe('hub drain — a cloud `error` is terminal', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-dl-')); log = createOpLog({ dir }); });
  afterEach(() => { log.close?.(); fs.rmSync(dir, { recursive: true, force: true }); });

  test('an op the cloud errored does NOT appear in the next drain batch', async () => {
    log.append(op('c1'));
    await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't',
      fetchImpl: okFetch([{ clientOpId: 'c1', status: 'error', error: 'missing staffId/staffRole' }]),
    });

    // The second drain is where the old bug showed: c1 rode it, and every one after.
    log.append(op('c2'));
    const second = recordingFetch([{ clientOpId: 'c2', status: 'applied' }]);
    await drainOpLog({ opLog: log, serverUrl: 'https://x', agentToken: 't', fetchImpl: second });

    assert.equal(second.batches.length, 1);
    assert.deepEqual(second.batches[0].map((o) => o.clientOpId), ['c2'],
      'a validation refusal cannot be fixed by retrying — it must not ride the next batch');
  });

  test('and it stays off every batch after a restart, not just in this process', async () => {
    log.append(op('c1'));
    await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't',
      fetchImpl: okFetch([{ clientOpId: 'c1', status: 'error', error: 'missing staffId/staffRole' }]),
    });
    log.close();

    const reopened = createOpLog({ dir });
    try {
      assert.deepEqual(reopened.pendingDrain().map((e) => e.clientOpId), [],
        'the terminal answer must be on disk, or a restart resurrects the loop');
    } finally { reopened.close?.(); }
  });

  test('the refused op is kept in a sibling dead-letter file, not thrown away', async () => {
    log.append(op('c1'));
    await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't',
      fetchImpl: okFetch([{ clientOpId: 'c1', status: 'error', error: 'missing staffId/staffRole' }]),
    });

    const file = path.join(dir, 'oplog.deadletter.jsonl');
    assert.ok(fs.existsSync(file), 'a refused op is still a real punch — it must be recoverable');
    const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].clientOpId, 'c1');
    assert.equal(rows[0].ref, 'A-c1', 'the whole envelope travels, so the slip stays findable');
    assert.equal(rows[0].error, 'missing staffId/staffRole');
    assert.ok(rows[0].deadLetteredAt);

    // And the op-log itself still holds it — the shift's record is never edited away.
    assert.equal(log.count(), 1);
  });

  test('the count is surfaced, and survives a restart', async () => {
    log.append(op('c1')); log.append(op('c2'));
    const out = await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't',
      fetchImpl: okFetch([
        { clientOpId: 'c1', status: 'error', error: 'missing staffId/staffRole' },
        { clientOpId: 'c2', status: 'applied' },
      ]),
    });
    assert.equal(out.deadLettered, 1);
    assert.equal(out.drained, 1);
    assert.equal(log.deadLetterCount(), 1);
    log.close();

    const reopened = createOpLog({ dir });
    try {
      assert.equal(reopened.deadLetterCount(), 1, 'an owner must still be told after a restart');
    } finally { reopened.close?.(); }
  });

  test('a transient failure is still NOT dead-lettered — only a refusal is', async () => {
    log.append(op('c1'));
    const out = await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't',
      fetchImpl: okFetch([{ clientOpId: 'c1', status: 'failed', terminal: false }]),
    });
    assert.equal(out.deadLettered, 0);
    assert.equal(log.pendingDrain().length, 1);
    assert.equal(log.deadLetterCount(), 0);
    assert.equal(fs.existsSync(path.join(dir, 'oplog.deadletter.jsonl')), false);
  });

  test('an unrecognised status is still left pending — only a known refusal is terminal', async () => {
    log.append(op('c1'));
    await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't',
      fetchImpl: okFetch([{ clientOpId: 'c1', status: 'something-new' }]),
    });
    assert.equal(log.pendingDrain().length, 1);
    assert.equal(log.deadLetterCount(), 0);
  });

  test('a terminal `failed` is marked drained but NOT dead-lettered — the cloud stored its own audit row', async () => {
    log.append(op('c1'));
    const out = await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't',
      fetchImpl: okFetch([{ clientOpId: 'c1', status: 'failed', terminal: true }]),
    });
    assert.equal(log.pendingDrain().length, 0);
    assert.equal(out.deadLettered, 0);
  });
});
