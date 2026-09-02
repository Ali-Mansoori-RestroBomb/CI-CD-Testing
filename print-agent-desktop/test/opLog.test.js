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

  test('a torn final line is ignored, not fatal — the power cut is the expected case', () => {
    log.append(op('1'));
    fs.appendFileSync(path.join(dir, 'oplog.jsonl'), '{"seq":2,"clientOpId":"tr');
    const reopened = createOpLog({ dir });
    assert.equal(reopened.count(), 1, 'the whole log must survive one broken line');
    assert.equal(reopened.append(op('2')).seq, 2);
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
