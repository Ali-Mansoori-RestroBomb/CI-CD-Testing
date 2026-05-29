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

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await ConnectImport.deleteMany({}); await Order.deleteMany({}); });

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
