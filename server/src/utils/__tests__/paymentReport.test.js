import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { computePaymentMixReport } from '../paymentReport.js';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

test('computePaymentMixReport sums method/source revenue over a window', async () => {
  const now = new Date();
  const start = new Date(now.getTime() - 60 * 60 * 1000);
  const end = new Date(now.getTime() + 60 * 60 * 1000);

  const r = await Restaurant.create({
    name: 'A',
    owner: { name: 'o', email: `a${Date.now()}${Math.random()}@x.com`, phone: '1', passwordHash: 'h' },
    settings: { timezone: 'Asia/Kolkata' },
  });

  await Order.create({
    restaurantId: r._id, status: 'served', total: 300, paymentMethod: 'cash', source: 'direct',
    orderType: 'counter', tableType: 'counter', createdAt: now,
    items: [{ name: 'x', quantity: 1, price: 300 }],
  });
  await Order.create({
    restaurantId: r._id, status: 'served', total: 200, paymentMethod: 'upi', source: 'swiggy',
    orderType: 'counter', tableType: 'counter', createdAt: now,
    items: [{ name: 'y', quantity: 1, price: 200 }],
  });

  const report = await computePaymentMixReport(r._id, { start, end });

  assert.equal(report.byMethod.cash.revenue, 300);
  assert.equal(report.byMethod.cash.orders, 1);
  assert.equal(report.byMethod.upi.revenue, 200);
  assert.equal(report.byMethod.upi.orders, 1);
  assert.equal(report.bySource.swiggy, 200);
  assert.equal(report.bySource.direct, 300);
  assert.equal(report.aggregatorSharePct, 40);
  assert.equal(report.total, 500);
  assert.equal(report.unsettledCount, 0);
  assert.equal(report.unsettledAmount, 0);
});
