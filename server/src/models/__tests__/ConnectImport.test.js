import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import ConnectImport from '../ConnectImport.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('ConnectImport defaults', async () => {
  const c = await ConnectImport.create({ restaurantId: new mongoose.Types.ObjectId(), uploadedByUserId: new mongoose.Types.ObjectId() });
  expect(c.status).toBe('uploading');
  expect(c.counts.ordersIngested).toBe(0);
});
