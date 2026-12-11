/**
 * Preset charges set to auto-apply ("Packaging 10%" on takeaway) were added by the
 * staff punch only. A kiosk takeaway never got them — Sip & Kush prod: 0 of its
 * kiosk takeaway orders carried the packaging preset (2026-10-08). The kiosk quotes
 * the same figure (customer-pwa/src/kiosk/kioskTotals.js), so the two must agree.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, app, lastRes;
let Restaurant, MenuItem, Table, Order;

const PACKAGING = { name: 'Packaging', type: 'percent', value: 10, autoApplyTo: 'takeaway', enabled: true };

describe('createOrder — auto-applied preset charges on kiosk orders', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Table = (await import('../models/Table.js')).default;
    Order = (await import('../models/Order.js')).default;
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
    await Promise.all([Restaurant, MenuItem, Table, Order].map((M) => M.deleteMany({})));
  });

  async function seed(charges, gstRatePercent = 5) {
    const sfx = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const restaurant = await Restaurant.create({
      name: 'Kiosk Cafe', slug: `kiosk-${sfx}`,
      owner: { name: 'O', email: `o-${sfx}@t.com`, phone: '9999999999', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true }, settings: { charges, gstRatePercent },
    });
    const menuItem = await MenuItem.create({ restaurantId: restaurant._id, name: 'Latte', price: 200, category: 'Coffee', isAvailable: true });
    const counter = await Table.create({ restaurantId: restaurant._id, tableNumber: 0, tableType: 'counter', label: 'Counter', qrToken: `c-${sfx}` });
    return { restaurant, menuItem, counter };
  }

  async function place(body) {
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).post('/test/orders').send(body);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await lastRes.punchSideEffects;
    return Order.findById(res.body._id).lean();
  }

  const kiosk = ({ restaurant, menuItem, counter }, isTakeaway, extra = {}) => ({
    restaurantId: String(restaurant._id), tableToken: counter.qrToken, orderType: 'counter', isTakeaway, intake: 'kiosk',
    items: [{ menuItemId: String(menuItem._id), quantity: 1, price: 200 }], ...extra,
  });

  it('a kiosk takeaway carries the takeaway preset, and GST is charged on it', async () => {
    const s = await seed([PACKAGING]);
    const o = await place(kiosk(s, true));
    assert.deepEqual(o.charges.map((c) => [c.name, c.amount, c.source]), [['Packaging', 20, 'preset']]);
    // (200 + 20) * 1.05 = 231
    assert.equal(o.total, 231);
  });

  it('a kiosk eat-here order does not get the takeaway preset', async () => {
    const s = await seed([PACKAGING]);
    const o = await place(kiosk(s, false));
    assert.equal((o.charges || []).length, 0);
    assert.equal(o.total, 210);
  });

  it('eat-here gets dine_in presets, and "all" applies to both', async () => {
    const s = await seed([
      { name: 'Service', type: 'flat', value: 15, autoApplyTo: 'dine_in', enabled: true },
      { name: 'Cup', type: 'flat', value: 5, autoApplyTo: 'all', enabled: true },
    ], 0);
    const here = await place(kiosk(s, false));
    assert.deepEqual(here.charges.map((c) => c.name).sort(), ['Cup', 'Service']);
    assert.equal(here.total, 220);
    const away = await place(kiosk(s, true));
    assert.deepEqual(away.charges.map((c) => c.name), ['Cup']);
    assert.equal(away.total, 205);
  });

  it('disabled and manual-only presets are never added', async () => {
    const s = await seed([
      { ...PACKAGING, enabled: false },
      { name: 'Bag', type: 'flat', value: 10, autoApplyTo: 'none', enabled: true },
    ], 0);
    const o = await place(kiosk(s, true));
    assert.equal((o.charges || []).length, 0);
    assert.equal(o.total, 200);
  });

  it('a self-order QR takeaway (not kiosk) is unchanged — the phone app is a separate fix', async () => {
    const s = await seed([PACKAGING]);
    const o = await place(kiosk(s, true, { intake: 'self_qr' }));
    assert.equal((o.charges || []).length, 0);
    assert.equal(o.total, 210);
  });
});
