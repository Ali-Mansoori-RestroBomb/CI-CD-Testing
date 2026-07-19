import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem;

const fakeIo = { to: () => ({ emit: () => {} }) };

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  // Import models so they are registered
  await import('../models/Ingredient.js');
  await import('../models/Notification.js');
  await import('../models/Voucher.js');
  await import('../models/Customer.js');
  // Ensure the partial-unique index exists for dedupe
  const Notification = mongoose.model('Notification');
  await Notification.createIndexes();
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

beforeEach(async () => {
  for (const coll of Object.values(mongoose.connection.collections)) {
    await coll.deleteMany({});
  }
});

async function seedIngredients() {
  const Ingredient = mongoose.model('Ingredient');
  const rid = new mongoose.Types.ObjectId();

  const low = await Ingredient.create({
    restaurantId: rid,
    name: 'Tomatoes',
    unit: 'kg',
    currentStock: 2,
    minimumStock: 5,
    isActive: true,
  });

  const healthy = await Ingredient.create({
    restaurantId: rid,
    name: 'Onions',
    unit: 'kg',
    currentStock: 10,
    minimumStock: 5,
    isActive: true,
  });

  const expiring = await Ingredient.create({
    restaurantId: rid,
    name: 'Cream',
    unit: 'L',
    currentStock: 3,
    minimumStock: 0,
    expiryDate: new Date(Date.now() + 2 * 86400000), // 2 days out
    isActive: true,
  });

  return { low, healthy, expiring, rid };
}

describe('notificationCron.service', () => {
  it('scanLowStock creates exactly one low_stock notification for the low ingredient', async () => {
    const { scanLowStock } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    await seedIngredients();

    await scanLowStock(fakeIo);

    const notifs = await Notification.find({ type: 'low_stock' }).lean();
    assert.equal(notifs.length, 1, 'should create exactly one low_stock notification');
    assert.equal(notifs[0].severity, 'warning');
  });

  it('scanLowStock is idempotent — calling twice still yields one notification (dedupe)', async () => {
    const { scanLowStock } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    await seedIngredients();

    await scanLowStock(fakeIo);
    await scanLowStock(fakeIo);

    const notifs = await Notification.find({ type: 'low_stock' }).lean();
    assert.equal(notifs.length, 1, 'dedupe: still one low_stock after two scans');
  });

  it('scanLowStock auto-resolves the low_stock notification when stock recovers', async () => {
    const { scanLowStock } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    const Ingredient = mongoose.model('Ingredient');
    const { low } = await seedIngredients();

    await scanLowStock(fakeIo);

    // Verify one open notification exists
    const before = await Notification.find({ type: 'low_stock', status: { $ne: 'resolved' } }).lean();
    assert.equal(before.length, 1, 'one open low_stock before recovery');

    // Recover stock above minimum (direct update for test — bypassing mutator is intentional here)
    await Ingredient.updateOne({ _id: low._id }, { $set: { currentStock: 10 } });

    await scanLowStock(fakeIo);

    const open = await Notification.find({ type: 'low_stock', status: { $ne: 'resolved' } }).lean();
    const resolved = await Notification.find({ type: 'low_stock', status: 'resolved' }).lean();
    assert.equal(open.length, 0, 'no open low_stock after recovery');
    assert.equal(resolved.length, 1, 'the low_stock notification is now resolved');
  });

  it('scanExpiringStock creates exactly one expiring_stock notification', async () => {
    const { scanExpiringStock } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    await seedIngredients();

    await scanExpiringStock(fakeIo);

    const notifs = await Notification.find({ type: 'expiring_stock' }).lean();
    assert.equal(notifs.length, 1, 'should create exactly one expiring_stock notification');
    assert.equal(notifs[0].severity, 'warning');
  });

  it('scanExpiringStock does not create notification for ingredient with no expiryDate', async () => {
    const { scanExpiringStock } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    const { healthy } = await seedIngredients();

    // Make sure healthy has no expiry
    assert.equal(healthy.expiryDate, null);

    await scanExpiringStock(fakeIo);

    // Only the expiring ingredient should produce a notification
    const notifs = await Notification.find({ type: 'expiring_stock' }).lean();
    assert.equal(notifs.length, 1, 'only the truly expiring ingredient triggers a notification');
  });

  it('scanExpiringVouchers notifies for a soon-expiring active voucher, not used/far/no-phone ones', async () => {
    const { scanExpiringVouchers } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    const Voucher = mongoose.model('Voucher');
    const rid = new mongoose.Types.ObjectId();

    await Voucher.create({ restaurantId: rid, phone: '9000000001', code: 'AAA111', source: 'follow', rewardText: 'Free cookie', status: 'active', expiresAt: new Date(Date.now() + 2 * 86400000) });
    await Voucher.create({ restaurantId: rid, phone: '9000000002', code: 'BBB222', source: 'follow', rewardText: 'Free chai', status: 'used', expiresAt: new Date(Date.now() + 2 * 86400000) });
    await Voucher.create({ restaurantId: rid, phone: '9000000003', code: 'CCC333', source: 'follow', rewardText: 'Far off', status: 'active', expiresAt: new Date(Date.now() + 20 * 86400000) });
    await Voucher.create({ restaurantId: rid, phone: '', code: 'DDD444', source: 'winback', rewardText: 'No phone', status: 'active', expiresAt: new Date(Date.now() + 1 * 86400000) });

    await scanExpiringVouchers(fakeIo);

    const notifs = await Notification.find({ type: 'voucher_expiring' }).lean();
    assert.equal(notifs.length, 1, 'only the active, soon-expiring, has-phone voucher notifies');
    assert.match(notifs[0].body, /AAA111/);
    assert.equal(notifs[0].meta.phone, '9000000001');
  });

  it('scanExpiringVouchers is idempotent — a voucher notifies only once', async () => {
    const { scanExpiringVouchers } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    const Voucher = mongoose.model('Voucher');
    const rid = new mongoose.Types.ObjectId();
    await Voucher.create({ restaurantId: rid, phone: '9000000009', code: 'EEE555', source: 'follow', rewardText: 'Free cookie', status: 'active', expiresAt: new Date(Date.now() + 2 * 86400000) });

    await scanExpiringVouchers(fakeIo);
    await scanExpiringVouchers(fakeIo);

    const notifs = await Notification.find({ type: 'voucher_expiring' }).lean();
    assert.equal(notifs.length, 1, 'dedupe by refId prevents repeat nudges');
  });
});
