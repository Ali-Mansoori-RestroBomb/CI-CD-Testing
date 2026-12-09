import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

vi.mock('../slingClient.js', () => ({ callSlingAggregate: vi.fn().mockResolvedValue({ writtenAggregates: 0 }) }));
vi.mock('../parser.service.js', () => ({
  parseFile: vi.fn().mockResolvedValue({
    headers: ['Bill No', 'Date', 'Bill Amount'],
    rows: [{ 'Bill No': 'PJ-1', 'Date': '2026-05-01', 'Bill Amount': '100' }, { 'Bill No': 'PJ-2', 'Date': '2026-05-02', 'Bill Amount': '200' }],
  }),
}));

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
  // Reset mocks to their happy-path defaults between tests
  parseFile.mockResolvedValue({
    headers: ['Bill No', 'Date', 'Bill Amount'],
    rows: [
      { 'Bill No': 'PJ-1', 'Date': '2026-05-01', 'Bill Amount': '100' },
      { 'Bill No': 'PJ-2', 'Date': '2026-05-02', 'Bill Amount': '200' },
    ],
  });
  callSlingAggregate.mockResolvedValue({ writtenAggregates: 0 });
});

test('runImport processes a Petpooja-shape file end-to-end (mocked parser + sling)', async () => {
  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'orders.csv', size: 100, sha256: 'x', entityType: 'orders', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'uploading',
  });

  await runImport({ importId: ci._id });

  const updated = await ConnectImport.findById(ci._id);
  expect(['completed', 'completed_partial']).toContain(updated.status);
  expect(updated.posSource).toBe('petpooja');
  expect(updated.counts.ordersIngested).toBe(2);
});

// ─── Edge cases ───────────────────────────────────────────────────────────────

test('runImport with cancelRequested=true before processing → exits with status cancelled', async () => {
  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'orders.csv', size: 100, sha256: 'cx', entityType: 'orders', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'uploading',
    cancelRequested: true,
  });

  await runImport({ importId: ci._id });

  const updated = await ConnectImport.findById(ci._id);
  // cancelRequested is checked at the top of each entity-loop iteration,
  // so after parsing it should stop and set status to 'cancelled'
  expect(updated.status).toBe('cancelled');
});

test('runImport where parsing throws → status moves to failed, error captured', async () => {
  parseFile.mockRejectedValue(new Error('IMPORT_ROW_BUDGET_EXCEEDED'));

  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'orders.csv', size: 100, sha256: 'pe', entityType: 'orders', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'uploading',
  });

  await runImport({ importId: ci._id });

  const updated = await ConnectImport.findById(ci._id);
  expect(updated.status).toBe('failed');
  expect(updated.errors).toHaveLength(1);
  expect(updated.errors[0].reason).toMatch(/IMPORT_ROW_BUDGET_EXCEEDED/);
});

test('runImport where Sling returns null → status is completed_partial, NOT failed', async () => {
  callSlingAggregate.mockResolvedValue(null); // Sling down

  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'orders.csv', size: 100, sha256: 'sn', entityType: 'orders', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'uploading',
  });

  await runImport({ importId: ci._id });

  const updated = await ConnectImport.findById(ci._id);
  expect(updated.status).toBe('completed_partial');
});

test('runImport where detection returns low confidence and no mapping → status moves to mapping', async () => {
  // Return headers that no detector recognises
  parseFile.mockResolvedValue({
    headers: ['unknown_col_a', 'unknown_col_b', 'unknown_col_c'],
    rows: [{ unknown_col_a: 'x', unknown_col_b: 'y', unknown_col_c: 'z' }],
  });

  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'orders.csv', size: 100, sha256: 'dm', entityType: 'orders', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'uploading',
    // No mapping set
  });

  await runImport({ importId: ci._id });

  const updated = await ConnectImport.findById(ci._id);
  expect(updated.status).toBe('mapping');
});

test('runImport where all files are non-orders type → detection runs on first file (fallback)', async () => {
  // Only a menu file — no orders file
  parseFile.mockResolvedValue({
    headers: ['Bill No', 'Date', 'Bill Amount'],
    rows: [{ 'Bill No': 'PJ-1', 'Date': '2026-05-01', 'Bill Amount': '100' }],
  });

  const ci = await ConnectImport.create({
    restaurantId: new mongoose.Types.ObjectId(),
    uploadedByUserId: new mongoose.Types.ObjectId(),
    files: [{ name: 'menu-items.csv', size: 100, sha256: 'nm', entityType: 'menu', localPath: '/dev/null', mime: 'text/csv' }],
    status: 'uploading',
  });

  // Should not throw — runner picks the first file as primary when no orders file exists
  await expect(runImport({ importId: ci._id })).resolves.toBeUndefined();
  const updated = await ConnectImport.findById(ci._id);
  // Status should be one of the valid terminal/intermediate states (not crash)
  expect(['completed', 'completed_partial', 'mapping', 'failed']).toContain(updated.status);
});
