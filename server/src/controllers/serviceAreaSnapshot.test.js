/**
 * The area is snapshotted at punch, not looked up at print time. Renaming an area
 * next month must not re-route bills already printed — the same rule that makes
 * Order.items[].category a snapshot.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, publicApp, staffApp;
let Restaurant, Table, MenuItem, TableSession, Order;
let rid, hallTable, dish;

describe('the order records the service area it was punched in', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'test-secret-long-enough-for-jwt-signing-32chars';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    await Order.init();

    const { createOrder, createManualOrder } = await import('./order.controller.js');

    publicApp = express();
    publicApp.use(express.json());
    publicApp.post('/test/orders', (req, _res, next) => { req.app.set('io', null); next(); }, createOrder);
    publicApp.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));

    staffApp = express();
    staffApp.use(express.json());
    staffApp.post('/test/:restaurantId/orders/manual', (req, _res, next) => {
      req.user = { id: 'staff-1', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    }, createManualOrder);
    staffApp.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}), MenuItem.deleteMany({}),
      TableSession.deleteMany({}), Order.deleteMany({}),
    ]);
    const r = await Restaurant.create({
      name: 'Kathiyawadi',
      slug: 'kath-' + Date.now(),
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9999999999', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { timezone: 'Asia/Kolkata', gstRatePercent: 0 },
      offlineDevices: [{ deviceId: 'toy-pc-1', label: 'C', areaName: 'Toy shop' }],
    });
    rid = r._id.toString();
    hallTable = await Table.create({
      restaurantId: rid, tableNumber: 7, label: 'T7', tableType: 'dine_in',
      floorOrWing: 'AC Hall 1', isActive: true, qrToken: `k-${Date.now()}`,
    });
    dish = await MenuItem.create({
      restaurantId: rid, name: 'Sev Tameta', price: 180, isAvailable: true,
      category: 'Kathiyawadi', courseOrder: 2,
    });
  });

  it('a dine-in punch takes the area from its table', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(publicApp).post('/test/orders').send({
      restaurantId: rid, tableId: hallTable._id.toString(), orderType: 'dine_in',
      items: [{ menuItemId: dish._id.toString(), quantity: 1 }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const stored = await Order.findById(res.body._id).lean();
    assert.equal(stored.serviceArea, 'AC Hall 1');
  });

  it('a counter punch takes the area from the device that rang it', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(staffApp).post(`/test/${rid}/orders/manual`).send({
      orderType: 'counter', deviceId: 'toy-pc-1',
      items: [{ menuItemId: dish._id.toString(), quantity: 1 }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const stored = await Order.findById(res.body._id).lean();
    assert.equal(stored.serviceArea, 'Toy shop');
  });

  it('an unknown device leaves the area unset rather than guessing', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(staffApp).post(`/test/${rid}/orders/manual`).send({
      orderType: 'counter', deviceId: 'never-registered',
      items: [{ menuItemId: dish._id.toString(), quantity: 1 }],
    });
    assert.equal(res.status, 201);
    const stored = await Order.findById(res.body._id).lean();
    assert.equal(stored.serviceArea, undefined);
  });

  it('a table with no floorOrWing leaves the area unset', async () => {
    const plain = await Table.create({
      restaurantId: rid, tableNumber: 8, label: 'T8', tableType: 'dine_in',
      isActive: true, qrToken: `p-${Date.now()}`,
    });
    const { default: supertest } = await import('supertest');
    const res = await supertest(publicApp).post('/test/orders').send({
      restaurantId: rid, tableId: plain._id.toString(), orderType: 'dine_in',
      items: [{ menuItemId: dish._id.toString(), quantity: 1 }],
    });
    assert.equal(res.status, 201);
    const stored = await Order.findById(res.body._id).lean();
    assert.equal(stored.serviceArea, undefined);
  });
});
