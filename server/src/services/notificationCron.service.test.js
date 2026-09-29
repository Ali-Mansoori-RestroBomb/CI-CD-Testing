import { describe, it, before, after, beforeEach, mock } from 'node:test';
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
  await import('../models/Restaurant.js');
  await import('../models/v2/Ingredient.js');
  // Ensure the partial-unique index exists for dedupe
  const Notification = mongoose.model('Notification');
  await Notification.createIndexes();
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

beforeEach(async () => {
  mock.restoreAll();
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

describe('notificationCron.service — v2 outlets (Task 12)', () => {
  function ownerFixture() {
    return {
      name: 'Owner',
      email: `owner-${Date.now()}-${Math.random()}@example.com`,
      phone: '9999999999',
      passwordHash: 'x',
    };
  }

  async function legacyOutlet() {
    const Restaurant = mongoose.model('Restaurant');
    return Restaurant.create({ name: 'Legacy outlet', owner: ownerFixture() });
  }

  async function v2Outlet() {
    const Restaurant = mongoose.model('Restaurant');
    return Restaurant.create({ name: 'V2 outlet', owner: ownerFixture(), flags: { inventoryV2: true } });
  }

  async function mixedFleet() {
    const Ingredient = mongoose.model('Ingredient');
    const IngredientV2 = mongoose.model('IngredientV2');

    const legacyRest = await legacyOutlet();
    const v2Rest = await v2Outlet();

    // A: legacy outlet, legacy ingredient below min.
    const legacyLow = await Ingredient.create({
      restaurantId: legacyRest._id,
      name: 'Legacy Tomatoes',
      unit: 'kg',
      currentStock: 1,
      minimumStock: 5,
      isActive: true,
    });

    // B: v2 outlet, migration-leftover legacy ingredient below min — must never fire.
    const leftoverLow = await Ingredient.create({
      restaurantId: v2Rest._id,
      name: 'Leftover Onions',
      unit: 'kg',
      currentStock: 1,
      minimumStock: 5,
      isActive: true,
    });

    // B: v2 outlet, v2 ingredient below par.
    const v2Low = await IngredientV2.create({
      restaurantId: v2Rest._id,
      name: 'V2 Chillies',
      unit: 'kg',
      stock: 1,
      par: 5,
      isActive: true,
    });

    return { legacyRest, v2Rest, legacyLow, leftoverLow, v2Low };
  }

  it('scanLowStock: legacy A, v2 B — one notif each, migration leftover on B stays silent', async () => {
    const { scanLowStock } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    const { legacyLow, leftoverLow, v2Low } = await mixedFleet();

    await scanLowStock(fakeIo);

    const notifs = await Notification.find({ type: 'low_stock' }).lean();
    assert.equal(notifs.length, 2, 'exactly one notification each for A legacy and B v2');

    const refIds = notifs.map((n) => String(n.refId));
    assert.ok(refIds.includes(String(legacyLow._id)), 'A legacy ingredient notified');
    assert.ok(refIds.includes(String(v2Low._id)), 'B v2 ingredient notified');
    assert.ok(!refIds.includes(String(leftoverLow._id)), 'B leftover legacy ingredient never notified');

    const v2Notif = notifs.find((n) => String(n.refId) === String(v2Low._id));
    assert.equal(v2Notif.deepLink, '/inventory/stock');
    assert.equal(v2Notif.meta.currentStock, 1);
    assert.equal(v2Notif.meta.minimumStock, 5);
  });

  it('scanLowStock: v2 ingredient back above par resolves by its own _id', async () => {
    const { scanLowStock } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    const IngredientV2 = mongoose.model('IngredientV2');
    const { v2Low } = await mixedFleet();

    await scanLowStock(fakeIo);
    let open = await Notification.find({ type: 'low_stock', status: { $ne: 'resolved' }, refId: v2Low._id }).lean();
    assert.equal(open.length, 1, 'v2 low_stock open before recovery');

    await IngredientV2.updateOne({ _id: v2Low._id }, { $set: { stock: 10 } });
    await scanLowStock(fakeIo);

    open = await Notification.find({ type: 'low_stock', status: { $ne: 'resolved' }, refId: v2Low._id }).lean();
    const resolved = await Notification.find({ type: 'low_stock', status: 'resolved', refId: v2Low._id }).lean();
    assert.equal(open.length, 0, 'no open v2 low_stock after recovery');
    assert.equal(resolved.length, 1, 'the v2 low_stock notification is resolved by its own _id');
  });

  it('scanExpiringStock: legacy A, v2 B — one notif each, migration leftover on B stays silent', async () => {
    const { scanExpiringStock } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    const Ingredient = mongoose.model('Ingredient');
    const IngredientV2 = mongoose.model('IngredientV2');

    const legacyRest = await legacyOutlet();
    const v2Rest = await v2Outlet();
    const soon = new Date(Date.now() + 2 * 86400000);

    const legacyExpiring = await Ingredient.create({
      restaurantId: legacyRest._id, name: 'Legacy Cream', unit: 'L', currentStock: 3, minimumStock: 0, expiryDate: soon, isActive: true,
    });
    const leftoverExpiring = await Ingredient.create({
      restaurantId: v2Rest._id, name: 'Leftover Cream', unit: 'L', currentStock: 3, minimumStock: 0, expiryDate: soon, isActive: true,
    });
    const v2Expiring = await IngredientV2.create({
      restaurantId: v2Rest._id, name: 'V2 Cream', unit: 'L', stock: 3, par: 0, expiryDate: soon, isActive: true,
    });

    await scanExpiringStock(fakeIo);

    const notifs = await Notification.find({ type: 'expiring_stock' }).lean();
    assert.equal(notifs.length, 2);
    const refIds = notifs.map((n) => String(n.refId));
    assert.ok(refIds.includes(String(legacyExpiring._id)));
    assert.ok(refIds.includes(String(v2Expiring._id)));
    assert.ok(!refIds.includes(String(leftoverExpiring._id)));

    const v2Notif = notifs.find((n) => String(n.refId) === String(v2Expiring._id));
    assert.equal(v2Notif.deepLink, '/inventory/stock');
  });
});

describe('notificationCron.service — fix round 1 (I1, M1)', () => {
  function ownerFixture() {
    return {
      name: 'Owner',
      email: `owner-${Date.now()}-${Math.random()}@example.com`,
      phone: '9999999999',
      passwordHash: 'x',
    };
  }

  async function v2Outlet() {
    const Restaurant = mongoose.model('Restaurant');
    return Restaurant.create({ name: 'V2 outlet', owner: ownerFixture(), flags: { inventoryV2: true } });
  }

  // I1: a v2 ingredient's `legacyId` points at the pre-cutover Ingredient
  // `_id` the same shelf item used to notify under. The legacy scan never
  // visits a v2 outlet any more, so only the v2 loop itself can ever resolve
  // that old reference — it must, every time it looks at that ingredient,
  // regardless of whether the v2 side is itself open or resolved.
  it('scanLowStock: resolves the pre-cutover legacy notification and leaves exactly the v2 one open', async () => {
    const { scanLowStock } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    const IngredientV2 = mongoose.model('IngredientV2');

    const rest = await v2Outlet();
    const legacyIngredientId = new mongoose.Types.ObjectId();

    // Notification open before cutover, keyed to the legacy ingredient's _id.
    await Notification.create({
      restaurantId: rest._id,
      type: 'low_stock',
      title: 'Low stock — Tomatoes',
      body: '1/5 kg',
      severity: 'warning',
      refType: 'ingredient',
      refId: legacyIngredientId,
      status: 'unread',
    });

    // The migrated row: new _id, legacyId points back, still below par.
    const v2Ing = await IngredientV2.create({
      restaurantId: rest._id,
      name: 'Tomatoes',
      unit: 'kg',
      stock: 1,
      par: 5,
      isActive: true,
      legacyId: legacyIngredientId,
    });

    await scanLowStock(fakeIo);

    const legacyNotif = await Notification.findOne({ refId: legacyIngredientId }).lean();
    assert.equal(legacyNotif.status, 'resolved', 'the pre-cutover legacy notification is resolved');

    const open = await Notification.find({ restaurantId: rest._id, type: 'low_stock', status: { $ne: 'resolved' } }).lean();
    assert.equal(open.length, 1, 'exactly one open low_stock notification remains');
    assert.equal(String(open[0].refId), String(v2Ing._id), 'the surviving open notification is the v2 one');
  });

  it('scanLowStock: legacy ref is resolved even when the v2 ingredient is itself back above par', async () => {
    const { scanLowStock } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    const IngredientV2 = mongoose.model('IngredientV2');

    const rest = await v2Outlet();
    const legacyIngredientId = new mongoose.Types.ObjectId();
    await Notification.create({
      restaurantId: rest._id, type: 'low_stock', title: 'Low stock — Onions', body: '1/5 kg',
      severity: 'warning', refType: 'ingredient', refId: legacyIngredientId, status: 'unread',
    });
    await IngredientV2.create({
      restaurantId: rest._id, name: 'Onions', unit: 'kg', stock: 10, par: 5, isActive: true,
      legacyId: legacyIngredientId,
    });

    await scanLowStock(fakeIo);

    const legacyNotif = await Notification.findOne({ refId: legacyIngredientId }).lean();
    assert.equal(legacyNotif.status, 'resolved', 'legacy ref resolved even though the v2 side never opened one');

    const open = await Notification.find({ restaurantId: rest._id, type: 'low_stock', status: { $ne: 'resolved' } }).lean();
    assert.equal(open.length, 0, 'no open low_stock left for this outlet');
  });

  it('scanExpiringStock: resolves the pre-cutover legacy notification and leaves exactly the v2 one open', async () => {
    const { scanExpiringStock } = await import('./notificationCron.service.js');
    const Notification = mongoose.model('Notification');
    const IngredientV2 = mongoose.model('IngredientV2');

    const rest = await v2Outlet();
    const legacyIngredientId = new mongoose.Types.ObjectId();
    const soon = new Date(Date.now() + 2 * 86400000);

    await Notification.create({
      restaurantId: rest._id, type: 'expiring_stock', title: 'Expiring — Cream', body: 'expires soon',
      severity: 'warning', refType: 'ingredient', refId: legacyIngredientId, status: 'unread',
    });
    const v2Ing = await IngredientV2.create({
      restaurantId: rest._id, name: 'Cream', unit: 'L', stock: 3, par: 0, isActive: true,
      expiryDate: soon, legacyId: legacyIngredientId,
    });

    await scanExpiringStock(fakeIo);

    const legacyNotif = await Notification.findOne({ refId: legacyIngredientId }).lean();
    assert.equal(legacyNotif.status, 'resolved');

    const open = await Notification.find({ restaurantId: rest._id, type: 'expiring_stock', status: { $ne: 'resolved' } }).lean();
    assert.equal(open.length, 1);
    assert.equal(String(open[0].refId), String(v2Ing._id));
  });

  // M1: error isolation.
  it('scanLowStock: a legacy-branch failure does not stop the v2 branch from running', async () => {
    const { scanLowStock } = await import('./notificationCron.service.js');
    const Ingredient = mongoose.model('Ingredient');
    const IngredientV2 = mongoose.model('IngredientV2');
    const Notification = mongoose.model('Notification');

    await mongoose.model('Restaurant').create({ name: 'Legacy outlet', owner: ownerFixture() });
    const v2Rest = await v2Outlet();
    await IngredientV2.create({
      restaurantId: v2Rest._id, name: 'Beans', unit: 'kg', stock: 1, par: 5, isActive: true,
    });

    mock.method(Ingredient, 'find', () => { throw new Error('boom: legacy query exploded'); });
    const errSpy = mock.method(console, 'error', () => {});

    await scanLowStock(fakeIo);

    const notifs = await Notification.find({ type: 'low_stock', restaurantId: v2Rest._id }).lean();
    assert.equal(notifs.length, 1, 'the v2 branch still ran and notified despite the legacy branch throwing');
    assert.ok(errSpy.mock.calls.length > 0, 'the legacy failure was logged, not swallowed silently');
  });

  it('scanLowStock: one ingredient failing to notify does not stop the rest of the v2 scan', async () => {
    const { scanLowStock } = await import('./notificationCron.service.js');
    const IngredientV2 = mongoose.model('IngredientV2');
    const Notification = mongoose.model('Notification');

    const rest = await v2Outlet();
    await IngredientV2.create({ restaurantId: rest._id, name: 'Aaa Fails', unit: 'kg', stock: 1, par: 5, isActive: true });
    await IngredientV2.create({ restaurantId: rest._id, name: 'Zzz Succeeds', unit: 'kg', stock: 1, par: 5, isActive: true });

    const originalCreate = Notification.create.bind(Notification);
    let calls = 0;
    mock.method(Notification, 'create', async (doc) => {
      calls += 1;
      if (calls === 1) throw new Error('boom: first insert exploded');
      return originalCreate(doc);
    });
    const errSpy = mock.method(console, 'error', () => {});

    await scanLowStock(fakeIo);

    const notifs = await Notification.find({ type: 'low_stock', restaurantId: rest._id }).lean();
    assert.equal(notifs.length, 1, 'the second ingredient still notified despite the first one throwing');
    assert.ok(errSpy.mock.calls.length > 0, 'the per-ingredient failure was logged');
  });
});
