/**
 * TDD: public createOrder applies loyaltyRedeemPoints (kiosk self-order).
 *
 * Mirrors createManualOrder's redeem: resolveCustomer → previewRedeem (clamp) →
 * reduce total → commitRedeem post-save. A raced/invalid redeem must SKIP (place
 * at full price), never 500.
 *
 * Run:
 *   cd server && MONGOMS_ARCH=arm64 node --test src/controllers/__tests__/createOrderRedeem.test.js
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer;
let app;
let Restaurant, Table, MenuItem, TableSession, Order, Customer;
let rid, counterTable, item;

function mountApp(createOrder) {
  const a = express();
  a.use(express.json());
  a.post('/test/orders', (req, _res, next) => { req.app.set('io', null); next(); }, createOrder);
  a.use((err, _req, res, _next) => { res.status(err.status || 500).json({ error: err.message || 'Internal error' }); });
  return a;
}

describe('public createOrder — loyalty redeem', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'test-secret-long-enough-for-jwt-signing-32chars';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../../models/Restaurant.js')).default;
    Table = (await import('../../models/Table.js')).default;
    MenuItem = (await import('../../models/MenuItem.js')).default;
    TableSession = (await import('../../models/TableSession.js')).default;
    Order = (await import('../../models/Order.js')).default;
    Customer = (await import('../../models/Customer.js')).default;
    await Order.init();
    const { createOrder } = await import('../order.controller.js');
    app = mountApp(createOrder);
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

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
    item = await MenuItem.create({
      restaurantId: rid, name: 'Combo Plate', price: 360, isAvailable: true, category: 'Food',
    });
  });

  async function place(body) {
    const { default: supertest } = await import('supertest');
    return supertest(app).post('/test/orders').send({
      restaurantId: rid,
      tableToken: counterTable.qrToken,
      orderType: 'counter',
      items: [{ menuItemId: item._id.toString(), quantity: 1, price: 360 }],
      ...body,
    });
  }

  it('redeems 100 pts on a ₹360 order → total 310, balance drops by 100', async () => {
    const cust = await Customer.create({ restaurantId: rid, phone: '7000000001', loyaltyPoints: 200 });
    const res = await place({ customerPhone: '7000000001', loyaltyRedeemPoints: 100 });
    assert.equal(res.status, 201, `got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.total, 310, `total should be 360 - 50 = 310, got ${res.body.total}`);
    const after = await Customer.findById(cust._id).lean();
    assert.equal(after.loyaltyPoints, 100, `balance should be 200 - 100 = 100, got ${after.loyaltyPoints}`);
  });

  it('over-request (500 pts, only 200) → skips redeem, full price, no 500, points intact', async () => {
    const cust = await Customer.create({ restaurantId: rid, phone: '7000000002', loyaltyPoints: 200 });
    const res = await place({ customerPhone: '7000000002', loyaltyRedeemPoints: 500 });
    assert.equal(res.status, 201, `got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.total, 360, `full price 360, got ${res.body.total}`);
    const after = await Customer.findById(cust._id).lean();
    assert.equal(after.loyaltyPoints, 200, `points must not change, got ${after.loyaltyPoints}`);
  });

  it('no matching customer → redeem skipped, full price, 201', async () => {
    const res = await place({ loyaltyRedeemPoints: 100 }); // no customerPhone
    assert.equal(res.status, 201, `got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.total, 360, `full price 360, got ${res.body.total}`);
  });
});
