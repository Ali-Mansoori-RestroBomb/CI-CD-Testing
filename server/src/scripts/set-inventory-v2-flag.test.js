import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, MenuItem, mod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'setFlagTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  MenuItem = (await import('../models/MenuItem.js')).default;
  mod = await import('./set-inventory-v2-flag.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({})]);
});

function ownerFixture() {
  return {
    name: 'Owner', email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999', passwordHash: 'x',
  };
}

describe('setInventoryV2Flag', () => {
  it('(a) turns the flag on and reports the previous value', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture() });
    const res = await mod.setInventoryV2Flag(r._id, true);
    assert.equal(res.enabled, true);
    assert.equal(res.previous, false);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.flags.inventoryV2, true);
  });

  it('(b) turns it off again', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture(), flags: { inventoryV2: true } });
    const res = await mod.setInventoryV2Flag(r._id, false);
    assert.equal(res.enabled, false);
    assert.equal(res.previous, true);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.flags.inventoryV2, false);
  });

  it('(c) throws on an unknown restaurant rather than silently doing nothing', async () => {
    await assert.rejects(
      mod.setInventoryV2Flag(new mongoose.Types.ObjectId(), true),
      /not found/i,
    );
  });
});

/**
 * Cutover precondition 2. An outlet carrying a dish left dark by its last legacy
 * service keeps it dark forever once the flag is on: the midnight cron that used
 * to revive it now skips v2 outlets, and the v2 engine only re-evaluates a dish
 * when one of its ingredients moves — which, for a dish nobody can order, never
 * happens. Clearing has to be part of the same operation that sets the flag.
 */
describe('cutover clears stale sold-out marks', () => {
  const dish = (restaurantId, name, extra) => MenuItem.create({
    restaurantId, name, price: 100, category: 'Mains', ...extra,
  });
  const reload = (id) => MenuItem.findById(id).lean();

  it('(d) turning the flag on revives a dish stranded by the legacy counter', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture() });
    const stranded = await dish(r._id, 'Yesterday\'s Dosa', {
      isAvailable: false, unavailableReason: 'sold_out',
    });

    const res = await mod.setInventoryV2Flag(r._id, true);

    const after = await reload(stranded._id);
    assert.equal(after.isAvailable, true, 'without this the dish never comes back');
    assert.equal(after.unavailableReason ?? null, null);
    assert.equal(res.clearedSoldOut, 1, 'the operator must be able to see what it touched');
  });

  it('(e) it leaves an owner\'s manual unavailability alone', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture() });
    const byReason = await dish(r._id, 'Off today', {
      isAvailable: false, unavailableReason: 'manual',
    });
    const byMode = await dish(r._id, 'Held by the chef', {
      isAvailable: false, unavailableReason: 'sold_out', availabilityMode: 'manual',
    });

    const res = await mod.setInventoryV2Flag(r._id, true);

    const a = await reload(byReason._id);
    assert.equal(a.isAvailable, false, 'a manual reason is the owner\'s, not the counter\'s');
    assert.equal(a.unavailableReason, 'manual');
    const b = await reload(byMode._id);
    assert.equal(b.isAvailable, false, 'availabilityMode manual is an owner decision too');
    assert.equal(res.clearedSoldOut, 0);
  });

  it('(f) it does not reach into another outlet\'s menu', async () => {
    const mine = await Restaurant.create({ name: 'Mine', owner: ownerFixture() });
    const theirs = await Restaurant.create({ name: 'Theirs', owner: ownerFixture() });
    const other = await dish(theirs._id, 'Their Dosa', {
      isAvailable: false, unavailableReason: 'sold_out',
    });

    await mod.setInventoryV2Flag(mine._id, true);

    assert.equal((await reload(other._id)).isAvailable, false);
  });

  it('(g) turning the flag OFF clears nothing', async () => {
    // Going back to legacy hands the field to the midnight cron again. Reviving
    // dishes on the way out would be an unasked-for menu change.
    const r = await Restaurant.create({
      name: 'Rollback', owner: ownerFixture(), flags: { inventoryV2: true },
    });
    const stranded = await dish(r._id, 'Dosa', {
      isAvailable: false, unavailableReason: 'sold_out',
    });

    const res = await mod.setInventoryV2Flag(r._id, false);

    assert.equal((await reload(stranded._id)).isAvailable, false);
    assert.equal(res.clearedSoldOut, 0);
  });
});
