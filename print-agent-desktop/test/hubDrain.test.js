// print-agent-desktop/test/hubDrain.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOpLog } from '../src/hub/opLog.js';
import { drainOpLog } from '../src/hub/drain.js';

let dir, log;
const op = (id) => ({ clientOpId: id, opType: 'create_order', ref: `A-${id}`, deviceId: 'd1', payload: {} });
const okFetch = (results) => async () => ({ ok: true, status: 200, json: async () => ({ results }) });

describe('hub drain', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-drain-')); log = createOpLog({ dir }); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('sends pending ops and marks the applied ones drained', async () => {
    log.append(op('c1')); log.append(op('c2'));
    const out = await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't',
      fetchImpl: okFetch([{ clientOpId: 'c1', status: 'applied', orderNumber: 'ORD-1' }, { clientOpId: 'c2', status: 'applied', orderNumber: 'ORD-2' }]),
    });
    assert.equal(out.drained, 2);
    assert.equal(log.pendingDrain().length, 0);
  });

  test('a duplicate counts as drained — the cloud already has it', async () => {
    log.append(op('c1'));
    await drainOpLog({ opLog: log, serverUrl: 'https://x', agentToken: 't', fetchImpl: okFetch([{ clientOpId: 'c1', status: 'duplicate' }]) });
    assert.equal(log.pendingDrain().length, 0);
  });

  test('a transient failure stays pending so the next drain retries it', async () => {
    log.append(op('c1'));
    await drainOpLog({ opLog: log, serverUrl: 'https://x', agentToken: 't', fetchImpl: okFetch([{ clientOpId: 'c1', status: 'failed', terminal: false }]) });
    assert.equal(log.pendingDrain().length, 1);
  });

  test('a TERMINAL failure is marked drained — retrying for ever is worse than stopping', async () => {
    log.append(op('c1'));
    await drainOpLog({ opLog: log, serverUrl: 'https://x', agentToken: 't', fetchImpl: okFetch([{ clientOpId: 'c1', status: 'failed', terminal: true }]) });
    assert.equal(log.pendingDrain().length, 0);
  });

  test('an unreachable cloud leaves everything pending and does not throw', async () => {
    log.append(op('c1'));
    const out = await drainOpLog({ opLog: log, serverUrl: 'https://x', agentToken: 't', fetchImpl: async () => { throw new Error('offline'); } });
    assert.equal(out.skipped, true);
    assert.equal(log.pendingDrain().length, 1);
  });

  test('nothing pending means no request at all', async () => {
    let called = 0;
    await drainOpLog({ opLog: log, serverUrl: 'https://x', agentToken: 't', fetchImpl: async () => { called += 1; return { ok: true, json: async () => ({ results: [] }) }; } });
    assert.equal(called, 0);
  });

  test('the real order numbers are announced so screens can stop showing a local ref', async () => {
    log.append(op('c1'));
    const seen = [];
    await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't', emit: (e) => seen.push(e),
      fetchImpl: okFetch([{ clientOpId: 'c1', status: 'applied', serverId: 'oid1', orderNumber: 'ORD-9' }]),
    });
    assert.equal(seen[0].clientOpId, 'c1');
    assert.equal(seen[0].orderNumber, 'ORD-9');
  });

  test('a large log is sent in batches rather than one enormous request', async () => {
    for (let i = 0; i < 250; i += 1) log.append(op(`c${i}`));
    const sizes = [];
    await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't', batchSize: 100,
      fetchImpl: async (_u, opts) => {
        const body = JSON.parse(opts.body);
        sizes.push(body.ops.length);
        return { ok: true, status: 200, json: async () => ({ results: body.ops.map((o) => ({ clientOpId: o.clientOpId, status: 'applied' })) }) };
      },
    });
    assert.deepEqual(sizes, [100, 100, 50]);
    assert.equal(log.pendingDrain().length, 0);
  });

  // --- staffId/staffRole ride along on the drain (mid-flight coordinator addition) ---
  // Nothing in drain.js needs to know these fields exist — it forwards whatever
  // opLog.pendingDrain() hands it — but this proves that forwarding is real, not
  // an accident of the fixture, and it is the field hubReplay.controller.js will
  // read to attribute the write to the person who made it instead of the device.
  test('staffId and staffRole (stamped by /hub/ops at append time) ride along on the drain payload', async () => {
    log.append({ ...op('c1'), staffId: 's1', staffRole: 'captain' });
    let sentOps;
    await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't',
      fetchImpl: async (_u, opts) => {
        sentOps = JSON.parse(opts.body).ops;
        return { ok: true, status: 200, json: async () => ({ results: [{ clientOpId: 'c1', status: 'applied' }] }) };
      },
    });
    assert.equal(sentOps[0].staffId, 's1');
    assert.equal(sentOps[0].staffRole, 'captain');
  });

  // --- Batch size must keep a request under the 1MB body-parser ceiling ---
  // server/src/app.js parses every request body through a global
  // express.json({limit:'1mb'}) BEFORE the hub-replay route's own larger limit ever
  // runs (server/src/routes/pairing.routes.js) — so 1MB, not 5MB, is the real
  // ceiling a drain request must stay under. This drives the batch with REALISTIC
  // order payloads (several items, modifiers, instructions — not the empty-payload
  // fixture the tests above use, which would never expose this) at the DEFAULT
  // batchSize/maxBatchBytes (neither passed explicitly) and checks every single
  // batch actually sent.
  test('every batch stays comfortably under the 1MB global body-parser limit, even for realistically large orders', async () => {
    const realisticItem = (i) => ({
      menuItemId: crypto.randomBytes(12).toString('hex'),
      name: `Extra Large Combo Platter Number ${i}`,
      quantity: 3,
      price: 349,
      variantKey: 'full-nonac',
      variantLabel: 'Full (Non-AC)',
      instructions: 'x'.repeat(140),
      selectedModifiers: Array.from({ length: 4 }, () => ({
        modifierGroupId: crypto.randomBytes(12).toString('hex'),
        optionId: crypto.randomBytes(12).toString('hex'),
      })),
    });
    // A deliberately heavy dine-in order — 25 items, 4 modifiers each, max-length
    // instructions — not a typical punch, but the case that would break a batch
    // sized purely by op COUNT.
    const heavyOp = (id) => ({
      clientOpId: id, opType: 'create_order', ref: `A-${id}`, deviceId: 'd1',
      staffId: 's1', staffRole: 'captain', clientTs: new Date().toISOString(),
      payload: {
        orderType: 'dine_in',
        tableId: crypto.randomBytes(12).toString('hex'),
        customerName: 'A Very Long Customer Name Indeed',
        customerPhone: '9876543210',
        paymentMethod: 'upi',
        items: Array.from({ length: 25 }, (_, i) => realisticItem(i)),
        charges: [{ name: 'Packaging', amount: 20 }, { name: 'Service', amount: 30 }],
        discounts: [{ name: 'Loyalty', amount: 50 }],
      },
    });
    for (let i = 0; i < 60; i += 1) log.append(heavyOp(`h${i}`));

    const oneMb = 1024 * 1024;
    const bodySizes = [];
    await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't',
      // batchSize/maxBatchBytes deliberately NOT passed — this is the production default.
      fetchImpl: async (_u, opts) => {
        bodySizes.push(Buffer.byteLength(opts.body));
        const body = JSON.parse(opts.body);
        return { ok: true, status: 200, json: async () => ({ results: body.ops.map((o) => ({ clientOpId: o.clientOpId, status: 'applied' })) }) };
      },
    });

    assert.ok(bodySizes.length > 1, 'sanity: 60 heavy orders must need more than one request');
    for (const size of bodySizes) {
      assert.ok(size < oneMb, `batch body was ${size} bytes — must stay under the 1MB global express.json limit`);
    }
    assert.equal(log.pendingDrain().length, 0);
  });
});
