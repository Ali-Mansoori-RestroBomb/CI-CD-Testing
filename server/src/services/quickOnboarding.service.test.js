import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('quickCreateRestaurant', () => {
  let mongoServer, Restaurant, Table, MenuItem, svc;
  const adminId = new mongoose.Types.ObjectId();
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    process.env.PWA_URL = process.env.PWA_URL || 'http://localhost:5174';
    await Restaurant.syncIndexes();
    svc = await import('./quickOnboarding.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); await Table.deleteMany({}); });

  const input = (o = {}) => ({ restaurantName: 'Sharma Dhaba', tableCount: 12, ownerPhone: '+91 98765 43210', ...o });

  test('creates trial store, N tables with unique tokens, owner flags', async () => {
    const { restaurant, tableCount, password } = await svc.quickCreateRestaurant(input(), { adminId });
    assert.equal(tableCount, 12);
    assert.match(password, /-\d{2}$/);
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.owner.phone, '9876543210');
    assert.equal(r.owner.name, 'Sharma Dhaba');
    assert.equal(r.owner.email, undefined);
    assert.equal(r.owner.mustChangePassword, true);
    assert.notEqual(r.owner.passwordHash, password);
    assert.equal(r.plan.tier, 'starter');
    assert.equal(r.plan.isActive, false);
    assert.equal(r.plan.trialTableLimit, 12);
    assert.equal(r.plan.tableLimitOverride, 12);
    const days = (new Date(r.plan.trialEndsAt) - Date.now()) / 86400000;
    assert.ok(days > 13.9 && days <= 14);
    assert.equal(r.onboarding.phase, 'menu');
    assert.equal(r.onboarding.source, 'admin_quick');
    assert.equal(String(r.onboarding.createdByAdmin), String(adminId));
    const tables = await Table.find({ restaurantId: r._id }).sort({ tableNumber: 1 }).lean();
    assert.deepEqual(tables.map((t) => t.tableNumber), [1,2,3,4,5,6,7,8,9,10,11,12]);
    assert.equal(new Set(tables.map((t) => t.qrToken)).size, 12);
    assert.ok(tables.every((t) => t.qrUrl));
  });

  test('phone already owning a store without email → 409 OWNER_PHONE_TAKEN', async () => {
    await svc.quickCreateRestaurant(input(), { adminId });
    await assert.rejects(
      svc.quickCreateRestaurant(input({ restaurantName: 'Second' }), { adminId }),
      (e) => e.status === 409 && e.code === 'OWNER_PHONE_TAKEN'
    );
  });

  test('same phone with a new email is allowed', async () => {
    await svc.quickCreateRestaurant(input(), { adminId });
    const { restaurant } = await svc.quickCreateRestaurant(input({ restaurantName: 'Second', ownerEmail: 'two@x.com' }), { adminId });
    assert.equal(restaurant.owner.email, 'two@x.com');
  });

  test('existing email → 409', async () => {
    await svc.quickCreateRestaurant(input({ ownerEmail: 'a@x.com' }), { adminId });
    await assert.rejects(
      svc.quickCreateRestaurant(input({ ownerPhone: '9123456789', ownerEmail: 'a@x.com' }), { adminId }),
      (e) => e.status === 409
    );
  });

  test('validation', async () => {
    const bad = [
      input({ restaurantName: 'A' }),
      input({ tableCount: 0 }),
      input({ tableCount: 101 }),
      input({ tableCount: 2.5 }),
      input({ ownerPhone: '12345' }),
    ];
    for (const b of bad) await assert.rejects(svc.quickCreateRestaurant(b, { adminId }), (e) => e.status === 400);
  });

  test('cloud_kitchen allows zero tables', async () => {
    const { tableCount } = await svc.quickCreateRestaurant(input({ tableCount: 0, segment: 'cloud_kitchen' }), { adminId });
    assert.equal(tableCount, 0);
  });

  test('table insert failure rolls back the restaurant', async () => {
    const orig = Table.insertMany;
    Table.insertMany = async () => { throw new Error('boom'); };
    try {
      await assert.rejects(svc.quickCreateRestaurant(input(), { adminId }), /boom/);
    } finally { Table.insertMany = orig; }
    assert.equal(await Restaurant.countDocuments(), 0);
    assert.equal(await Table.countDocuments(), 0);
  });

  test('existing email in different case → 409 (case-insensitive like login)', async () => {
    await Restaurant.create({ name: 'Old', slug: 'old', owner: { name: 'o', email: 'Mixed@X.com', phone: '9000000003', passwordHash: 'h' }, plan: { tier: 'starter' } });
    await assert.rejects(
      svc.quickCreateRestaurant(input({ ownerEmail: 'mixed@x.com' }), { adminId }),
      (e) => e.status === 409
    );
  });

  test('a failing cleanup still rethrows the ORIGINAL error and tries every cleanup', async () => {
    const origInsert = Table.insertMany;
    const origDeleteMany = Table.deleteMany;
    let restaurantDeleteCalled = false;
    const origDeleteOne = Restaurant.deleteOne;
    Table.insertMany = async () => { throw new Error('boom-original'); };
    Table.deleteMany = async () => { throw new Error('cleanup-failed'); };
    Restaurant.deleteOne = function (...a) { restaurantDeleteCalled = true; return origDeleteOne.apply(this, a); };
    const origErr = console.error;
    const logged = [];
    console.error = (...a) => { logged.push(a.map(String).join(' ')); };
    let password;
    try {
      await assert.rejects(svc.quickCreateRestaurant(input(), { adminId }), /boom-original/);
    } finally {
      Table.insertMany = origInsert; Table.deleteMany = origDeleteMany; Restaurant.deleteOne = origDeleteOne;
      console.error = origErr;
    }
    assert.ok(restaurantDeleteCalled, 'restaurant cleanup runs even when table cleanup throws');
    assert.equal(await Restaurant.countDocuments(), 0);
    assert.ok(logged.some((l) => /cleanup/i.test(l)), 'cleanup failure is logged');
    assert.ok(!logged.some((l) => /passwordHash|\$2[aby]\$/.test(l)), 'no password material in logs');
  });

  test('getQuickStatus reports booleans only', async () => {
    const { restaurant } = await svc.quickCreateRestaurant(input(), { adminId });
    const s = await svc.getQuickStatus(restaurant._id);
    assert.deepEqual(Object.keys(s).sort(), ['firstOwnerLoginAt', 'menuItemCount', 'ownerSignedIn', 'passwordChanged', 'tableCount']);
    assert.equal(s.ownerSignedIn, false);
    assert.equal(s.passwordChanged, false);
    assert.equal(s.tableCount, 12);
    assert.equal(s.menuItemCount, 0);
  });
});
