// print-agent-desktop/test/opLog.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOpLog } from '../src/hub/opLog.js';

let dir, log;
const op = (id) => ({
  clientOpId: id, opType: 'create_order', ref: `A-${id}`, deviceId: 'dev-1',
  clientTs: new Date().toISOString(), payload: { items: [{ name: 'Chai', price: 20, quantity: 1 }] },
});

describe('opLog', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-oplog-')); log = createOpLog({ dir }); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('appends and reads back in order', () => {
    log.append(op('1')); log.append(op('2'));
    assert.deepEqual(log.all().map((e) => e.clientOpId), ['1', '2']);
    assert.deepEqual(log.all().map((e) => e.seq), [1, 2]);
  });

  test('the same clientOpId twice returns the first entry and appends nothing', () => {
    const a = log.append(op('1'));
    const b = log.append(op('1'));
    assert.equal(b.seq, a.seq);
    assert.equal(log.count(), 1);
  });

  test('survives a restart — the log is the durable record, not the memory', () => {
    log.append(op('1')); log.append(op('2'));
    const reopened = createOpLog({ dir });
    assert.equal(reopened.count(), 2);
    assert.equal(reopened.append(op('3')).seq, 3, 'sequence continues across a restart');
  });

  test('since(seq) returns only what a device has not seen', () => {
    log.append(op('1')); log.append(op('2')); log.append(op('3'));
    assert.deepEqual(log.since(1).map((e) => e.clientOpId), ['2', '3']);
    assert.deepEqual(log.since(0).map((e) => e.clientOpId), ['1', '2', '3']);
    assert.deepEqual(log.since(99), []);
  });

  test('since(seq) falls back to "everything" for a garbage value, not silently to "nothing"', () => {
    // Number('abc') is NaN, and `e.seq > NaN` is false for every entry — a screen
    // reading an empty catch-up off a garbage ?since= would believe itself caught
    // up when it is not.
    log.append(op('1')); log.append(op('2'));
    assert.deepEqual(log.since('abc').map((e) => e.clientOpId), ['1', '2']);
    assert.deepEqual(log.since(undefined).map((e) => e.clientOpId), ['1', '2']);
  });

  // CRITICAL — a client-supplied `drainedAt` must never be stored: `pendingDrain()`
  // would skip that op for ever, and the order it describes would be logged,
  // cooked, printed and settled while never reaching the cloud. `append()` must
  // build the stored record from an explicit allow-list, not by spreading whatever
  // it is handed.
  test('a caller-supplied drainedAt (or any other bookkeeping field) is stripped, never stored', () => {
    log.append({ ...op('1'), drainedAt: '2020-01-01T00:00:00.000Z', seq: 999, receivedAt: 'lies' });
    assert.equal(log.count(), 1);
    assert.equal(log.pendingDrain().length, 1, 'a caller must not be able to mark its own op pre-drained');
    const stored = log.all()[0];
    assert.equal(stored.drainedAt, undefined);
    assert.equal(stored.seq, 1, 'seq is opLog-owned — a caller cannot pick its own');
    assert.notEqual(stored.receivedAt, 'lies');
  });

  // CRITICAL — this is a REWRITE of the original torn-final-line test, whose old
  // assertion (`reopened.append(op('2')).seq === 2`) read from the in-memory array
  // the append itself just populated and never checked what actually reached disk.
  // 8/8 green on that version proved nothing about durability. The real bug: write()
  // appended `json + '\n'` with no LEADING newline, so a torn tail with no trailing
  // newline got the next record concatenated onto it — one unparseable physical
  // line — and on the FOLLOWING restart both records were dropped, not just the
  // torn one. This test reopens a SECOND time, from a THIRD instance, so the
  // assertion can only pass if op('2') actually persisted to disk as its own
  // parseable line.
  test('a torn final line does not swallow the NEXT op — only the torn line itself is lost', () => {
    log.append(op('1'));
    // Simulate a power cut mid-write: raw bytes with NO trailing newline.
    fs.appendFileSync(path.join(dir, 'oplog.jsonl'), '{"seq":2,"clientOpId":"tr');

    const reopened = createOpLog({ dir });
    assert.equal(reopened.count(), 1, 'the whole log must survive one broken line');
    assert.equal(reopened.append(op('2')).seq, 2);

    // The proof: a THIRD instance, reading the file fresh from disk, must still
    // see op 2 — not lose it together with the torn line on the next restart.
    const reopenedAgain = createOpLog({ dir });
    assert.equal(reopenedAgain.count(), 2, 'op 2 must survive a SECOND restart, not just live in memory');
    assert.deepEqual(reopenedAgain.all().map((e) => e.clientOpId), ['1', '2']);
  });

  // CRITICAL — a markDrained marker line is `{clientOpId, seq, drainedAt}`, no
  // opType. If the op line it was meant to merge into never made it to disk (this
  // torn-line hazard, or anything else), load() must not promote the marker itself
  // into a first-class, itemless "order" — opToOrder() would still render it, and
  // every screen calling GET /hub/ops would see a ghost ticket.
  test('a drain marker with no matching op is dropped, not rendered as a ghost ticket', () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, 'oplog.jsonl'),
      `${JSON.stringify({ clientOpId: 'ghost', seq: 1, drainedAt: new Date().toISOString() })}\n`,
    );
    const reopened = createOpLog({ dir });
    assert.equal(reopened.count(), 0, 'a bare marker with nothing to merge into must not become an entry');
    assert.deepEqual(reopened.all(), []);
  });

  test('a drain marker DOES merge onto its matching op when the op line is present', () => {
    // The normal case, unaffected by the fix above: markDrained's own marker line
    // still needs to merge onto a real prior entry on reload.
    log.append(op('1'));
    log.markDrained(['1']);
    const reopened = createOpLog({ dir });
    assert.equal(reopened.count(), 1);
    assert.ok(reopened.all()[0].drainedAt, 'the marker must still merge when the op line IS present');
  });

  test('drained ops are remembered so a second drain does not resend them', () => {
    log.append(op('1')); log.append(op('2'));
    assert.equal(log.pendingDrain().length, 2);
    log.markDrained(['1']);
    assert.deepEqual(log.pendingDrain().map((e) => e.clientOpId), ['2']);
    assert.equal(createOpLog({ dir }).pendingDrain().length, 1, 'drained state survives a restart');
  });

  test('the log is RETAINED after draining, so a disputed shift can be reconstructed', () => {
    log.append(op('1'));
    log.markDrained(['1']);
    assert.equal(log.count(), 1);
    assert.equal(log.all()[0].drainedAt !== undefined, true);
  });

  test('an op missing clientOpId is refused rather than stored', () => {
    assert.throws(() => log.append({ opType: 'create_order' }), /clientOpId/);
    assert.equal(log.count(), 0);
  });
});
