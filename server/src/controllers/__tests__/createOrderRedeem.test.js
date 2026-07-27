/**
 * TDD: public createOrder applies loyaltyRedeemPoints (kiosk self-order).
 *
 * Mirrors createManualOrder's redeem: resolveCustomer → previewRedeem (clamp) →
 * reduce total → commitRedeem post-save. A raced/invalid redeem must SKIP (place
 * at full price), never 500.
 *
 * Run: cd server && MONGOMS_ARCH=arm64 node node_modules/vitest/vitest.mjs run \
 *   src/controllers/__tests__/createOrderRedeem.test.js
 */
import express from 'express';
import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
process.env.JWT_SECRET = 'test-secret-long-enough-for-jwt-signing-32chars';

const { default: Restaurant } = await import('../../models/Restaurant.js');
const { default: Table } = await import('../../models/Table.js');
const { default: MenuItem } = await import('../../models/MenuItem.js');
const { default: TableSession } = await import('../../models/TableSession.js');
const { default: Order } = await import('../../models/Order.js');
const { default: Customer } = await import('../../models/Customer.js');
const { createOrder } = await import('../order.controller.js');

let mongo;
let rid, counterTable, item;

function app() {
  const a = express();
  a.use(express.json());
  a.post('/test/orders', (req, _res, next) => { req.app.set('io', null); next(); }, createOrder);
  a.use((err, _req, res, _next) => { res.status(err.status || 500).json({ error: err.message || 'Internal error' }); });
  return a;
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await Order.init();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

beforeEach(async () => {
  await Promise.all([
    Restaurant.deleteMany({}), Table.deleteMany({}), MenuItem.deleteMany({}),
    TableSession.deleteMany({}), Order.deleteMany({}), Customer.deleteMany({}),
  ]);
  const r = await Restaurant.create({
    name: 'Redeem Cafe',
    slug: 'redeem-' + Date.now(),
    owner: { name: 'O', email: `o-${Date.now()}@test.com`, phone: '9999999999', passwordHash: 'h' },
    plan: { tier: 'custom', isActive: true, featureOverrides: { loyaltyProgram: true } },
    settings: {
      timezone: 'Asia/Kolkata',
      gstRatePercent: 0,
      loyalty: { enabled: true, earnPointsPer100: 5, redeemValuePerPoint: 0.5, minRedeemPoints: 50 },
    },
  });
  rid = r._id.toString();
  counterTable = await Table.create({
    restaurantId: rid, tableNumber: 0, label: 'Counter', tableType: 'counter',
    isActive: true, qrToken: `counter-${rid}-${Date.now()}`,
  });
  item = await MenuItem.create({ restaurantId: rid, name: 'Combo Plate', price: 360, isAvailable: true, category: 'Food' });
});

function place(body) {
  return request(app()).post('/test/orders').send({
    restaurantId: rid,
    tableToken: counterTable.qrToken,
    orderType: 'counter',
    items: [{ menuItemId: item._id.toString(), quantity: 1, price: 360 }],
    ...body,
  });
}

describe('public createOrder — loyalty redeem', () => {
  it('redeems 100 pts on a ₹360 order → total 310, balance drops by 100', async () => {
    const cust = await Customer.create({ restaurantId: rid, phone: '7000000001', loyaltyPoints: 200 });
    const res = await place({ customerPhone: '7000000001', loyaltyRedeemPoints: 100 });
    expect(res.status).toBe(201);
    expect(res.body.total).toBe(310); // 360 − (100 × 0.5)
    const after = await Customer.findById(cust._id).lean();
    expect(after.loyaltyPoints).toBe(100);
  });

  it('over-request (500 pts, only 200) → skips redeem, full price, no 500, points intact', async () => {
    const cust = await Customer.create({ restaurantId: rid, phone: '7000000002', loyaltyPoints: 200 });
    const res = await place({ customerPhone: '7000000002', loyaltyRedeemPoints: 500 });
    expect(res.status).toBe(201);
    expect(res.body.total).toBe(360);
    const after = await Customer.findById(cust._id).lean();
    expect(after.loyaltyPoints).toBe(200);
  });

  it('no matching customer → redeem skipped, full price, 201', async () => {
    const res = await place({ loyaltyRedeemPoints: 100 });
    expect(res.status).toBe(201);
    expect(res.body.total).toBe(360);
  });
});
