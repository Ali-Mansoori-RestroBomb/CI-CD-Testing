// print-agent-desktop/test/opLogDurability.test.js
//
// IMPORTANT #1 — the op-log is the SOLE holder of a hub-origin punch.
//
// `offlineOutbox.js`'s `persistOp` deliberately keeps no device-side copy once the hub
// acks, and `api.js`'s `/hub/ops` fans the op out to the kitchen immediately after the
// append. So between `fs.appendFileSync` returning (at the page cache) and the OS
// write-back actually reaching the platter — seconds to tens of seconds — an order can
// be acked, cooked, printed and then lost outright by a power cut. A power cut is THE
// canonical failure this whole feature exists to survive.
//
// These tests do not assert against the in-memory `entries` array. An earlier
// torn-line test on this branch was 8/8 green while the bug was live because it did
// exactly that. Durability is proved here two ways: by reopening the log from disk,
// and by observing that every append's `fsyncSync` runs on a descriptor whose file
// ALREADY contains the record's bytes.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOpLog } from '../src/hub/opLog.js';

let dir, log, file;
const op = (id) => ({
  clientOpId: id, opType: 'create_order', ref: `A-${id}`, deviceId: 'dev-1',
  clientTs: new Date().toISOString(), payload: { items: [{ name: 'Chai', price: 20, quantity: 1 }] },
});

/** Run `fn` with fs.fsyncSync watched; returns the file size the kernel saw at each fsync. */
function withFsyncWatched(fn) {
  const real = fs.fsyncSync;
  const sizes = [];
  fs.fsyncSync = (fd) => {
    const out = real(fd);
    // The size AFTER the real fsync — an fsync that ran before the write would show a
    // file short of the record it was supposed to be flushing.
    sizes.push(fs.fstatSync(fd).size);
    return out;
  };
  try { fn(); } finally { fs.fsyncSync = real; }
  return sizes;
}

describe('opLog durability', () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-oplog-dur-'));
    file = path.join(dir, 'oplog.jsonl');
    log = createOpLog({ dir });
  });
  afterEach(() => {
    log.close?.();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('every append is fsynced, and the fsync covers the record just written', () => {
    const sizes = withFsyncWatched(() => { log.append(op('1')); log.append(op('2')); });

    assert.equal(sizes.length, 2, 'each append must reach the platter, not just the page cache');
    assert.ok(sizes[0] > 0, 'the first fsync must already see the first record on disk');
    assert.ok(sizes[1] > sizes[0], 'the second fsync must see more than the first did');
    assert.equal(
      sizes[1], fs.statSync(file).size,
      'the last fsync must have flushed the whole file — an fsync before the write would be worthless',
    );
  });

  test('the drained marker is fsynced too — the same write path, the same guarantee', () => {
    log.append(op('1'));
    const sizes = withFsyncWatched(() => log.markDrained(['1']));
    assert.equal(sizes.length, 1);
    assert.equal(sizes[0], fs.statSync(file).size);
  });

  test('the log is opened once, not reopened per append', () => {
    const real = fs.openSync;
    let opens = 0;
    fs.openSync = (...a) => { if (String(a[0]) === file) opens += 1; return real(...a); };
    try {
      log.append(op('1')); log.append(op('2')); log.append(op('3'));
    } finally { fs.openSync = real; }
    assert.equal(opens, 1, 'a shift is hundreds of rows — one descriptor, held open');
  });

  test('a failed write throws rather than acking an op that is not on disk', () => {
    // The client is entitled to discard its own copy ONLY because the hub said the op
    // is durable. A write that failed must reach the route as a 500, so the punch
    // falls back to the device's outbox (and, per Critical #1, is drained back later).
    const real = fs.writeSync;
    fs.writeSync = () => { throw new Error('ENOSPC: no space left on device'); };
    try {
      assert.throws(() => log.append(op('1')), /ENOSPC/);
    } finally { fs.writeSync = real; }

    // And the log recovers: the next append must land as its own parseable line, not
    // be concatenated onto whatever half-record the failed write may have left.
    log.append(op('2'));
    const reopened = createOpLog({ dir });
    try {
      assert.deepEqual(reopened.all().map((e) => e.clientOpId), ['2']);
    } finally { reopened.close?.(); }
  });

  test('reopened from disk, a shift is exactly what was appended — envelope intact', () => {
    log.append(op('1'));
    log.append({ ...op('2'), staffId: 'st-9', staffRole: 'cashier' });
    log.markDrained(['1']);

    const reopened = createOpLog({ dir });
    try {
      assert.deepEqual(reopened.all().map((e) => e.clientOpId), ['1', '2']);
      assert.deepEqual(reopened.pendingDrain().map((e) => e.clientOpId), ['2']);
      const second = reopened.all()[1];
      assert.equal(second.staffId, 'st-9');
      assert.equal(second.staffRole, 'cashier');
      assert.deepEqual(second.payload.items[0], { name: 'Chai', price: 20, quantity: 1 });
    } finally { reopened.close?.(); }
  });

  test('the torn-final-line tolerance still holds with a held-open descriptor', () => {
    log.append(op('1'));
    // A power cut mid-write: raw bytes, no trailing newline. Written by a DIFFERENT
    // handle, exactly as a crashed previous process would have left them.
    fs.appendFileSync(file, '{"seq":2,"clientOpId":"tr');

    const reopened = createOpLog({ dir });
    try {
      assert.equal(reopened.count(), 1, 'the whole log must survive one broken line');
      reopened.append(op('2'));
    } finally { reopened.close?.(); }

    const third = createOpLog({ dir });
    try {
      assert.deepEqual(third.all().map((e) => e.clientOpId), ['1', '2'],
        'only the torn line is lost — never the record written after it');
    } finally { third.close?.(); }
  });
});
