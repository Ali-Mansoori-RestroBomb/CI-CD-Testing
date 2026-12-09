/**
 * Customer-placed orders (kiosk, self-order / dine-in QR, customer PWA) saved the
 * typed name + number on the ORDER but never created a Customer — only the POS
 * punch did. Benne Podi Ahmedabad: 76 kiosk orders with a phone, 61 distinct
 * customers, 0 on the Customers page (2026-10-05).
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, app, lastRes;
let Restaurant, MenuItem, Table, TableSession, Order, Customer;

describe('createOrder — customer attribution', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    Customer = (await import('../models/Customer.js')).default;
    const { createOrder } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    const io = { to: () => ({ emit: () => {} }), of: () => ({ to: () => ({ emit: () => {} }) }) };
    app.post('/test/orders', (req, res, next) => { req.app.set('io', io); lastRes = res; next(); }, createOrder);
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, MenuItem, Table, TableSession, Order, Customer].map((M) => M.deleteMany({})));
  });

  async function seed({ pwaOrderApproval = false } = {}) {
    const sfx = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const restaurant = await Restaurant.create({
      name: 'Kiosk Cafe', slug: `kiosk-${sfx}`,
      owner: { name: 'O', email: `o-${sfx}@t.com`, phone: '9999999999', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true }, settings: { pwaOrderApproval },
    });
    const menuItem = await MenuItem.create({ restaurantId: restaurant._id, name: 'Dose', price: 150, category: 'Dose', isAvailable: true });
    const counter = await Table.create({ restaurantId: restaurant._id, tableNumber: 0, tableType: 'counter', label: 'Counter', qrToken: `c-${sfx}` });
    const table = await Table.create({ restaurantId: restaurant._id, tableNumber: 1, qrToken: `t-${sfx}` });
    await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, startedAt: new Date() });
    return { restaurant, menuItem, counter, table };
  }

  async function place(body) {
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).post('/test/orders').send(body);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await lastRes.punchSideEffects;
    return res.body;
  }

  it('a kiosk order with name + number creates the customer, counts it and links the order', async () => {
    const { restaurant, menuItem, counter } = await seed();
    const order = await place({
      restaurantId: String(restaurant._id), tableToken: counter.qrToken, orderType: 'counter', isTakeaway: true, intake: 'kiosk',
      customerName: 'Asha', customerPhone: '9812345678',
      items: [{ menuItemId: String(menuItem._id), quantity: 1, price: 150 }],
    });
    const c = await Customer.findOne({ restaurantId: restaurant._id, phone: '9812345678' }).lean();
    assert.ok(c, 'customer saved');
    assert.equal(c.name, 'Asha');
    assert.equal(c.orderCount, 1);
    assert.ok(c.totalSpend > 0);
    assert.equal(String((await Order.findById(order._id).lean()).customerId), String(c._id));
  });

  it('the same number again is the same customer, counted twice', async () => {
    const { restaurant, menuItem, counter } = await seed();
    const body = {
      restaurantId: String(restaurant._id), tableToken: counter.qrToken, orderType: 'counter', isTakeaway: true, intake: 'kiosk',
      customerName: 'Asha', customerPhone: '9812345678',
      items: [{ menuItemId: String(menuItem._id), quantity: 1, price: 150 }],
    };
    await place(body);
    await place(body);
    assert.equal(await Customer.countDocuments({ restaurantId: restaurant._id }), 1);
    assert.equal((await Customer.findOne({ restaurantId: restaurant._id }).lean()).orderCount, 2);
  });

  it('an order awaiting approval saves the contact but is not counted', async () => {
    const { restaurant, menuItem, table } = await seed({ pwaOrderApproval: true });
    const order = await place({
      restaurantId: String(restaurant._id), tableToken: table.qrToken,
      customerName: 'Ravi', customerPhone: '9800000001',
      items: [{ menuItemId: String(menuItem._id), quantity: 1, price: 150 }],
    });
    assert.equal(order.status, 'pending_approval');
    const c = await Customer.findOne({ restaurantId: restaurant._id, phone: '9800000001' }).lean();
    assert.ok(c, 'contact saved');
    assert.equal(c.name, 'Ravi');
    assert.ok(!c.orderCount, 'not counted until it actually happens');
  });

  it('no number, no customer', async () => {
    const { restaurant, menuItem, counter } = await seed();
    await place({
      restaurantId: String(restaurant._id), tableToken: counter.qrToken, orderType: 'counter', isTakeaway: true, intake: 'kiosk',
      customerName: 'Walk-in',
      items: [{ menuItemId: String(menuItem._id), quantity: 1, price: 150 }],
    });
    assert.equal(await Customer.countDocuments({ restaurantId: restaurant._id }), 0);
  });
});
