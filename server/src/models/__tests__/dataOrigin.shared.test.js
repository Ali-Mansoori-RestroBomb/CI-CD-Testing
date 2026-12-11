import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import MenuItem from '../MenuItem.js';
import Customer from '../Customer.js';
import StockLog from '../StockLog.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test.each([
  ['MenuItem', MenuItem, { restaurantId: new mongoose.Types.ObjectId(), name: 'X', category: 'C', price: 100 }],
  ['Customer', Customer, { restaurantId: new mongoose.Types.ObjectId(), phone: '+91 9999999999' }],
  ['StockLog', StockLog, { restaurantId: new mongoose.Types.ObjectId(), ingredientId: new mongoose.Types.ObjectId(), type: 'consumption', quantity: -1, referenceType: 'order' }],
])('%s has dataOrigin subdoc defaulting to native', async (_, Model, fields) => {
  const doc = await Model.create(fields);
  expect(doc.dataOrigin.kind).toBe('native');
});
