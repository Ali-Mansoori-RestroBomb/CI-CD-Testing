import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../Order.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('Order.source defaults to native', async () => {
  const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'ORD-1', orderType: 'dine_in', items: [] });
  expect(o.source.kind).toBe('native');
});

test('Order.source accepts imported kinds', async () => {
  const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'ORD-2', orderType: 'dine_in', items: [], source: { kind: 'petpooja' } });
  expect(o.source.kind).toBe('petpooja');
});
