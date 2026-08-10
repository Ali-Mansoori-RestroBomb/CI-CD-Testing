import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, MenuItem, cronSvc;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'soldOutOwnerTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  cronSvc = await import('../cron.service.js');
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
    name: 'Owner',
    email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999',
    passwordHash: 'x',
  };
}

async function outlet(name, flags) {
  return Restaurant.create({ name, owner: ownerFixture(), ...(flags ? { flags } : {}) });
}

/** A stock-tracked dish that sold out during yesterday's service. */
async function soldOutDish(restaurantId, name, overrides = {}) {
  return MenuItem.create({
    restaurantId,
    name,
    price: 100,
    category: 'Mains',
    stockTrackingEnabled: true,
    dailyStock: 10,
    stockRemaining: 0,
    isAvailable: false,
    unavailableReason: 'sold_out',
    ...overrides,
  });
}

const reload = (id) => MenuItem.findById(id).lean();

// These are BEHAVIOURAL: they seed real documents, run the real reset body and
// read the documents back. Nothing here asserts on file contents — a source
// assertion survives a guard-polarity flip, and this task exists precisely
// because of a polarity problem (no restaurant filter at all).
//
// The plan's (a) and (b) — asserting isInventoryV2 answers the flag — are
// dropped: stockRouter.test.js (a)/(b)/(e) already pin that seam by routing
// real deductions through it, so repeating the flag read here adds nothing.
describe('sold-out has exactly one owner per outlet', () => {
  it('(c) the midnight reset leaves a v2 outlet alone', async () => {
    // The real two-owners bug, and Task 6's guard does NOT cover it: that guard
    // is on the punch path, this is a cron. The migration never clears
    // stockTrackingEnabled and the menu editor still sets it, so a cut-over
    // outlet can carry tracked dishes indefinitely.
    const legacy = await outlet('Legacy');
    const v2 = await outlet('Cut over', { inventoryV2: true });
    await soldOutDish(legacy._id, 'Legacy Dosa');
    const v2Dish = await soldOutDish(v2._id, 'V2 Dosa');

    await cronSvc.resetDailyStock();

    const after = await reload(v2Dish._id);
    assert.equal(after.isAvailable, false, 'v2 outlet: the rule engine owns isAvailable, not the cron');
    assert.equal(after.unavailableReason, 'sold_out');
    assert.equal(after.stockRemaining, 0, 'v2 outlet: the legacy counter is not the cron\'s to refill');
  });

  it('(d) the midnight reset still revives a legacy outlet, or dishes strand sold out forever', async () => {
    // The other half. Whatever excludes v2 outlets must not exclude legacy ones,
    // and it must still restore BOTH halves — the counter and the flag.
    const legacy = await outlet('Legacy');
    const v2 = await outlet('Cut over', { inventoryV2: true });
    const legacyDish = await soldOutDish(legacy._id, 'Legacy Dosa');
    await soldOutDish(v2._id, 'V2 Dosa');

    await cronSvc.resetDailyStock();

    const after = await reload(legacyDish._id);
    assert.equal(after.isAvailable, true, 'legacy outlet: without this the dish never comes back');
    assert.equal(after.stockRemaining, 10, 'legacy outlet: the counter must refill from dailyStock');
    assert.equal(after.unavailableReason ?? null, null);
  });

  it('(e) an outlet that set the flag explicitly false is still legacy', async () => {
    const off = await outlet('Flag off', { inventoryV2: false });
    const dish = await soldOutDish(off._id, 'Dosa');

    await cronSvc.resetDailyStock();

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, true);
    assert.equal(after.stockRemaining, 10);
  });

  it('(f) the reset still ignores dishes with no daily stock set', async () => {
    // Pre-existing behaviour of the query being rewritten: a tracked dish with
    // dailyStock 0 is not on the counter, so the cron must not force it back
    // available over an owner's manual decision.
    const legacy = await outlet('Legacy');
    const dish = await soldOutDish(legacy._id, 'Off-menu today', {
      dailyStock: 0,
      unavailableReason: 'manual',
    });

    await cronSvc.resetDailyStock();

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, false);
    assert.equal(after.unavailableReason, 'manual');
  });

  it('(g) the reset works when no outlet has cut over yet', async () => {
    // The exclusion list is empty on every outlet today; an empty list must not
    // turn into a filter that matches nothing.
    const legacy = await outlet('Legacy');
    const dish = await soldOutDish(legacy._id, 'Dosa');

    await cronSvc.resetDailyStock();

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, true);
    assert.equal(after.stockRemaining, 10);
  });
});
