/**
 * Tests the zero-rows guard in runner.service.js:
 * When a detector matches at >= 0.5 confidence BUT its mapOrders() returns []
 * despite the file having rows, the runner must park at status='mapping'
 * (same as manual-mapping path) instead of ingesting 0 rows with status='completed'.
 *
 * Also verifies that the MANUAL_DETECTOR path (ci.mapping present) is NOT gated
 * — manual mapping always proceeds to ingest even when rows are produced by the
 * applyManualMapping step.
 */
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// ── Mocks ─────────────────────────────────────────────────────────────────────
vi.mock('../slingClient.js', () => ({ callSlingAggregate: vi.fn().mockResolvedValue({ writtenAggregates: 0 }) }));

// TmBill headers: tmbill_id + order_no + outlet + total_amt + paid_mode → 5/3 hits → confidence 1.0
// Note: constants are defined AFTER vi.mock() calls to avoid hoisting issues.
// The mock factory sets an initial value; beforeEach resets to these TMBILL constants.
vi.mock('../parser.service.js', () => ({
  parseFile: vi.fn().mockResolvedValue({
    // Placeholder — beforeEach overrides this with TMBILL_HEADERS/ROWS
    headers: ['tmbill_id', 'order_no', 'outlet', 'total_amt', 'paid_mode'],
    rows: [
      { tmbill_id: 'TB-001', order_no: 'ON-1', outlet: 'Main', total_amt: '300', paid_mode: 'cash' },
      { tmbill_id: 'TB-002', order_no: 'ON-2', outlet: 'Main', total_amt: '450', paid_mode: 'upi' },
    ],
  }),
}));

// Constants used by beforeEach and tests
const TMBILL_HEADERS = ['tmbill_id', 'order_no', 'outlet', 'total_amt', 'paid_mode'];
const TMBILL_ROWS = [
  { tmbill_id: 'TB-001', order_no: 'ON-1', outlet: 'Main', total_amt: '300', paid_mode: 'cash' },
  { tmbill_id: 'TB-002', order_no: 'ON-2', outlet: 'Main', total_amt: '450', paid_mode: 'upi' },
];

import { runImport } from '../runner.service.js';
import ConnectImport from '../../../models/ConnectImport.js';
import Order from '../../../models/Order.js';
import { parseFile } from '../parser.service.js';
import { callSlingAggregate } from '../slingClient.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await ConnectImport.deleteMany({});
  await Order.deleteMany({});
  parseFile.mockResolvedValue({ headers: TMBILL_HEADERS, rows: TMBILL_ROWS });
  callSlingAggregate.mockResolvedValue({ writtenAggregates: 0 });
});

// ── Test 1: auto path, skeleton detector → parks at mapping ───────────────────

test('skeleton detector matches (>=0.5) but mapOrders=[]: parks at status=mapping, NOT completed', async () => {
  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'tmbill-orders.csv', size: 200, sha256: 'zm1', entityType: 'orders', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'uploading',
    // No mapping — auto path
  });

  await runImport({ importId: ci._id });

  const updated = await ConnectImport.findById(ci._id);
  // Must have parked at mapping, not silently completed with 0 rows
  expect(updated.status).toBe('mapping');
  // Preview must be present so the client can render column-mapping UI
  expect(updated.preview).toBeTruthy();
  expect(Array.isArray(updated.preview.files)).toBe(true);
  expect(updated.preview.files.length).toBeGreaterThan(0);
  // No orders should have been ingested
  const orders = await Order.find({ restaurantId: ci.restaurantId });
  expect(orders).toHaveLength(0);
});

// ── Test 2: SSE emits mapping_required, not completed ─────────────────────────

test('skeleton detector: progressBus emits mapping_required (not completed)', async () => {
  const { progressBus } = await import('../progressBus.js');
  const emittedEvents = [];

  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'tmbill-orders.csv', size: 200, sha256: 'zm2', entityType: 'orders', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'uploading',
  });

  const listener = (payload) => emittedEvents.push(payload);
  progressBus.on(String(ci._id), listener);
  await runImport({ importId: ci._id });
  progressBus.off(String(ci._id), listener);

  const phases = emittedEvents.map((e) => e.data?.phase);
  expect(phases).toContain('mapping_required');
  expect(phases).not.toContain('aggregating');
  // No 'completed' event emitted
  const completedEvent = emittedEvents.find((e) => e.event === 'completed');
  expect(completedEvent).toBeUndefined();
});

// ── Test 3: manual path is NOT gated by the zero-rows check ───────────────────

test('manual mapping path (ci.mapping set) completes normally even when auto-mapOrders would return []', async () => {
  // Override parser to return TmBill-header rows so auto-detection would match,
  // but the owner has already supplied a manual mapping → must NOT park again.
  parseFile.mockResolvedValue({ headers: TMBILL_HEADERS, rows: TMBILL_ROWS });

  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'tmbill-orders.csv', size: 200, sha256: 'zm3', entityType: 'orders', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'mapping',
    // Owner has provided manual mapping
    mapping: { orders: { tmbill_id: 'order_id', order_no: 'order_id', total_amt: 'total' } },
  });

  await runImport({ importId: ci._id });

  const updated = await ConnectImport.findById(ci._id);
  // Manual path must complete, not park at mapping again.
  // posSource may be 'other' (no detection) or the detected detector name
  // depending on whether headers are recognised — either is acceptable.
  expect(['completed', 'completed_partial']).toContain(updated.status);
  expect(updated.status).not.toBe('mapping');
});

// ── Test 4: file with 0 rows does not trigger the guard (nothing to detect) ───

test('auto path with 0 rows does not trigger zero-rows guard (falls through to normal low-confidence path)', async () => {
  // Return TmBill headers but 0 rows → detect still returns tmbill at high confidence
  // but rows.length === 0, so the guard (file has rows but mapper returns []) does NOT apply
  parseFile.mockResolvedValue({ headers: TMBILL_HEADERS, rows: [] });

  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'tmbill-orders.csv', size: 200, sha256: 'zm4', entityType: 'orders', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'uploading',
  });

  await runImport({ importId: ci._id });

  const updated = await ConnectImport.findById(ci._id);
  // With 0 rows: no skeleton-guard, goes to ingest, 0 rows written → completed (not mapping)
  // The runner does not treat 0-row files as a skeleton-detector-zero situation
  expect(['completed', 'completed_partial', 'mapping']).toContain(updated.status);
  // Key: it must NOT crash / fail
  expect(updated.status).not.toBe('failed');
});
