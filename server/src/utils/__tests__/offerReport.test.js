import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../models/Restaurant.js';
import Offer from '../../models/Offer.js';
import Order from '../../models/Order.js';
import OfferRedemption from '../../models/OfferRedemption.js';
import { computeOfferReport } from '../offerReport.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('computeOfferReport aggregates redemptions, discount and revenue for a single branch', async () => {
  const now = new Date();
  const start = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const end = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  const r = await Restaurant.create({ name: 'B', owner: { name: 'o', email: `b${Date.now()}${Math.random()}@x.com`, phone: '1', passwordHash: 'h' }, settings: { timezone: 'Asia/Kolkata' } });
  const off = await Offer.create({ restaurantId: r._id, label: 'Flat 50', type: 'fixed', value: 50, code: 'FLAT50', startAt: new Date(Date.now() - 1e6), endAt: new Date(Date.now() + 1e6), isActive: true });
  const otherOff = await Offer.create({ restaurantId: r._id, label: 'Untouched', type: 'fixed', value: 10, startAt: new Date(Date.now() - 1e6), endAt: new Date(Date.now() + 1e6), isActive: true });

  const o1 = await Order.create({ restaurantId: r._id, status: 'served', total: 150, orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'x', quantity: 1, price: 200 }] });
  const o2 = await Order.create({ restaurantId: r._id, status: 'served', total: 250, orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'x', quantity: 1, price: 300 }] });
  // out-of-window redemption should be excluded
  const o3 = await Order.create({ restaurantId: r._id, status: 'served', total: 999, orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'x', quantity: 1, price: 999 }] });

  await OfferRedemption.create([
    { restaurantId: r._id, offerId: off._id, orderId: o1._id, discountAmount: 50, redeemedAt: now },
    { restaurantId: r._id, offerId: off._id, orderId: o2._id, discountAmount: 50, redeemedAt: now },
    { restaurantId: r._id, offerId: off._id, orderId: o3._id, discountAmount: 50, redeemedAt: new Date(now.getTime() - 48 * 60 * 60 * 1000) },
  ]);

  const rows = await computeOfferReport(r._id, { start, end });
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.offerId, String(off._id));
  assert.equal(row.label, 'Flat 50');
  assert.equal(row.code, 'FLAT50');
  assert.equal(row.type, 'fixed');
  assert.equal(row.redemptions, 2);
  assert.equal(row.discountGiven, 100);
  assert.equal(row.revenueOnOffer, 400);
  assert.equal(row.aovWithOffer, 200);

  const emptyRows = await computeOfferReport(r._id, { start: new Date('2000-01-01'), end: new Date('2000-01-02') });
  assert.deepEqual(emptyRows, []);
  void otherOff;
});
