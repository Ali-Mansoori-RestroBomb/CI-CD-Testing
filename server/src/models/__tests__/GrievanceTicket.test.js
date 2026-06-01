import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import GrievanceTicket from '../GrievanceTicket.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('GrievanceTicket defaults to open', async () => {
  const t = await GrievanceTicket.create({
    restaurantId: new mongoose.Types.ObjectId(),
    openedByUserId: new mongoose.Types.ObjectId(),
    subject: 'S', body: 'B', dpdpClassification: 'general'
  });
  expect(t.status).toBe('open');
});
