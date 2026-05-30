/**
 * Tests the manual-mapping import path end-to-end:
 *   1. Low-confidence detection → parks at 'mapping', emits a real preview payload
 *   2. Owner supplies mapping → runImport again → completes with dataOrigin.kind='other'
 */
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

vi.mock('../slingClient.js', () => ({ callSlingAggregate: vi.fn().mockResolvedValue({ writtenAggregates: 0 }) }));
vi.mock('../parser.service.js', () => ({
  parseFile: vi.fn().mockResolvedValue({
    headers: ['Bill', 'When', 'Amt'],
    rows: [
      { Bill: 'B-001', When: '2026-05-01 12:00', Amt: '250' },
      { Bill: 'B-002', When: '2026-05-02 13:00', Amt: '400' },
    ],
  }),
}));

// Headers that no detector recognises → detection returns { detector: null }
const UNKNOWN_HEADERS = ['Bill', 'When', 'Amt'];
const UNKNOWN_ROWS = [
  { Bill: 'B-001', When: '2026-05-01 12:00', Amt: '250' },
  { Bill: 'B-002', When: '2026-05-02 13:00', Amt: '400' },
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
  parseFile.mockResolvedValue({ headers: UNKNOWN_HEADERS, rows: UNKNOWN_ROWS });
  callSlingAggregate.mockResolvedValue({ writtenAggregates: 0 });
});

// ── Test 1: parks at 'mapping' and emits a real preview payload ───────────────

test('unknown headers → status=mapping, preview has files[].columnMapping and samplePreview', async () => {
  const emittedEvents = [];
  // Capture events emitted via progressBus
  const { progressBus } = await import('../progressBus.js');

  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'orders.csv', size: 100, sha256: 'mx1', entityType: 'orders', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'uploading',
  });

  const listener = (payload) => emittedEvents.push(payload);
  progressBus.on(String(ci._id), listener);

  await runImport({ importId: ci._id });

  progressBus.off(String(ci._id), listener);

  const updated = await ConnectImport.findById(ci._id);
  expect(updated.status).toBe('mapping');

  // Preview must be persisted on the document
  expect(updated.preview).toBeTruthy();
  expect(Array.isArray(updated.preview.files)).toBe(true);
  expect(updated.preview.files).toHaveLength(1);

  const f = updated.preview.files[0];
  expect(f.columnMapping).toBeDefined();
  expect(f.columnMapping.length).toBe(UNKNOWN_HEADERS.length);
  // All canonical values are null (no auto-detection)
  f.columnMapping.forEach((cm) => {
    expect(UNKNOWN_HEADERS).toContain(cm.source);
    expect(cm.canonical).toBeNull();
  });
  expect(Array.isArray(f.samplePreview)).toBe(true);
  expect(f.samplePreview.length).toBeGreaterThan(0);

  // The SSE event must carry the preview nested under .preview
  const mappingEvent = emittedEvents.find((e) => e.data?.phase === 'mapping_required');
  expect(mappingEvent).toBeTruthy();
  expect(mappingEvent.data.preview).toBeDefined();
  expect(mappingEvent.data.preview.files[0].columnMapping.length).toBe(UNKNOWN_HEADERS.length);
});

// ── Test 2: after owner supplies mapping → completes with dataOrigin.kind='other' ─

test('with ci.mapping set → runImport completes, orders tagged dataOrigin.kind=other', async () => {
  // The owner has supplied a mapping: { orders: { Bill: 'order_id', When: 'placed_at', Amt: 'total' } }
  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'orders.csv', size: 100, sha256: 'mx2', entityType: 'orders', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'mapping',
    mapping: { orders: { Bill: 'order_id', When: 'placed_at', Amt: 'total' } },
  });

  await runImport({ importId: ci._id });

  const updated = await ConnectImport.findById(ci._id);
  expect(['completed', 'completed_partial']).toContain(updated.status);
  expect(updated.posSource).toBe('other');

  // All ingested orders must be tagged with kind='other'
  const orders = await Order.find({ restaurantId: ci.restaurantId });
  expect(orders.length).toBeGreaterThan(0);
  orders.forEach((o) => {
    expect(o.dataOrigin.kind).toBe('other');
  });
});
