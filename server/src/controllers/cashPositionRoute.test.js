import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { getCashPosition } from './cashPosition.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({})]); });

test('getCashPosition returns the two-pool shape', async () => {
  const rid = new mongoose.Types.ObjectId();
  await Restaurant.collection.insertOne({ _id: rid, name: 'T', settings: { businessDayStart: 0, cashRegister: { fixedFloat: 500 } } });
  await Order.collection.insertMany([
    { restaurantId: rid, status: 'served', paymentMethod: 'cash', total: 1200, createdAt: new Date() },
    { restaurantId: rid, status: 'served', paymentMethod: 'upi', total: 800, createdAt: new Date() },
  ]);

  let body;
  const res = { json: (b) => { body = b; } };
  await getCashPosition({ params: { restaurantId: String(rid) } }, res, (e) => { throw e; });

  assert.equal(typeof body.cashInHand.total, 'number');
  assert.equal(body.cashInHand.total, 1200);
  assert.equal(body.cashInBank.total, 800);
  assert.equal(body.float, 500);
});
