import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../Order.js';
import MenuItem from '../MenuItem.js';
import Customer from '../Customer.js';
import StockLog from '../StockLog.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('Order saves with dataOrigin.kind = "other" (manually-mapped import)', async () => {
  const doc = await Order.create({
    restaurantId: new mongoose.Types.ObjectId(),
    orderNumber: 'ORD-OTHER-1',
    orderType: 'dine_in',
    items: [],
    dataOrigin: { kind: 'other' },
  });
  expect(doc.dataOrigin.kind).toBe('other');
});

test.each([
  ['MenuItem', MenuItem, { restaurantId: new mongoose.Types.ObjectId(), name: 'X', category: 'C', price: 100 }],
  ['Customer', Customer, { restaurantId: new mongoose.Types.ObjectId(), phone: '+91 8888888888' }],
  ['StockLog', StockLog, { restaurantId: new mongoose.Types.ObjectId(), ingredientId: new mongoose.Types.ObjectId(), type: 'consumption', quantity: -1, referenceType: 'order' }],
])('%s saves with dataOrigin.kind = "other"', async (_, Model, fields) => {
  const doc = await Model.create({ ...fields, dataOrigin: { kind: 'other' } });
  expect(doc.dataOrigin.kind).toBe('other');
});
