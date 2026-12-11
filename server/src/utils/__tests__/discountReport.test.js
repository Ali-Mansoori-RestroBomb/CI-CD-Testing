import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { computeDiscountReport } from '../discountReport.js';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

test('computeDiscountReport sums discount/cancel/refund over a window', async () => {
  const now = new Date();
  const start = new Date(now.getTime() - 60 * 60 * 1000);
  const end = new Date(now.getTime() + 60 * 60 * 1000);

  const r = await Restaurant.create({
    name: 'A',
    owner: { name: 'o', email: `a${Date.now()}${Math.random()}@x.com`, phone: '1', passwordHash: 'h' },
    settings: { timezone: 'Asia/Kolkata' },
  });

  await Order.create({ restaurantId: r._id, status: 'served', total: 150, discountAmount: 50, orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'x', quantity: 1, price: 200 }] });
  await Order.create({ restaurantId: r._id, status: 'cancelled', total: 99, orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'x', quantity: 1, price: 99 }] });
  await Order.create({ restaurantId: r._id, status: 'served', total: 80, orderType: 'counter', tableType: 'counter', payment: { status: 'refunded' }, createdAt: now, items: [{ name: 'x', quantity: 1, price: 80 }] });

  const report = await computeDiscountReport(r._id, { start, end });

  assert.equal(report.discountTotal, 50);
  assert.equal(report.discountedOrders, 1);
  assert.equal(report.cancelledCount, 1);
  assert.equal(report.cancelledAmount, 99);
  assert.equal(report.refundedCount, 1);
  assert.equal(report.refundedAmount, 80);
});
