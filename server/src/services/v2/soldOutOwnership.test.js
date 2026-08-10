import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, MenuItem, cronSvc, menuCtl, router;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'soldOutOwnerTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  cronSvc = await import('../cron.service.js');
  menuCtl = await import('../../controllers/menu.controller.js');
  router = await import('./stockRouter.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({})]);
  router.__clearFlagCache();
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

/**
 * The shape that is actually on disk for most outlets: a Restaurant document
 * with NO `flags` key, written before flags.inventoryV2 existed.
 *
 * It has to go through the raw driver. `flags.inventoryV2` carries
 * `default: false` (models/Restaurant.js), so anything created through Mongoose
 * — including outlet('Legacy') above — is stored with an explicit
 * `flags: { inventoryV2: false }` and is byte-identical to test (e). Without
 * this fixture the majority prod shape has no coverage at all.
 */
async function preFlagOutlet(name) {
  const _id = new mongoose.Types.ObjectId();
  await mongoose.connection.collection('restaurants').insertOne({
    _id,
    name,
    owner: ownerFixture(),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return { _id };
}

/** Drive resetAllStock directly — it is a controller, not a service. */
async function callResetAllStock(restaurantId) {
  const id = String(restaurantId);
  const captured = {};
  const res = {
    json(body) {
      captured.body = body;
      return res;
    },
  };
  await menuCtl.resetAllStock(
    { params: { restaurantId: id }, user: { restaurantId: id } },
    res,
    (err) => {
      throw err;
    }
  );
  return captured.body;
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
    assert.equal(
      after.isAvailable,
      false,
      'v2 outlet: isAvailable is not the cron\'s to decide. What this test asserts is only that the cron stands down — the rule engine now owns the field (services/v2/recomputeAvailability.js) and re-derives it on every ledger movement, but it fires on stock movements, not on a clock, so nothing should have moved this dish here.'
    );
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

  it('(h) an outlet whose document predates the flag is still legacy', async () => {
    // The prod shape, and the one that matters most: a Restaurant with no
    // `flags` key at all. Test (e) cannot stand in for it — the schema default
    // makes an explicitly-false outlet and a Mongoose-created one identical on
    // disk. The probe must ask for `true`, not "not false": read the missing
    // field as v2 and every outlet that has never had the flag written — which
    // is all of them — is excluded from the reset, stranding its sold-out
    // dishes dark forever. That is the exact failure this exclusion exists to
    // prevent, inflicted on the outlets it was supposed to leave alone.
    const old = await preFlagOutlet('Pre-flag legacy');
    const dish = await soldOutDish(old._id, 'Dosa');

    await cronSvc.resetDailyStock();

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, true, 'a document with no flags key is legacy, not v2');
    assert.equal(after.stockRemaining, 10);
  });

  it('(i) the reset ignores a dish that is not stock-tracked', async () => {
    // stockTrackingEnabled, dailyStock and stockRemaining are three independent
    // entries in updateItem's allow-list (menu.controller.js), so turning
    // tracking off leaves a non-zero dailyStock behind and this combination is
    // reachable. Such a dish is not on the counter at all — nothing decrements
    // it, so nothing should revive it — and force-setting it available would
    // overwrite an owner's manual decision every midnight.
    const legacy = await outlet('Legacy');
    const dish = await soldOutDish(legacy._id, 'Tracking off', {
      stockTrackingEnabled: false,
      stockRemaining: 3,
      unavailableReason: 'manual',
    });

    await cronSvc.resetDailyStock();

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, false, 'an untracked dish is not the cron\'s to revive');
    assert.equal(after.stockRemaining, 3);
    assert.equal(after.unavailableReason, 'manual');
  });

  it('(j) the manual "reset all stock" endpoint is a no-op on a v2 outlet', async () => {
    // Same $set as the cron, so the same exclusion, and per outlet it reaches
    // further: no dailyStock filter. It has no caller in the monorepo today,
    // which is the only thing keeping it off a cut-over outlet — and Slice 5
    // reworks the menu screens and could give it a button.
    const v2 = await outlet('Cut over', { inventoryV2: true });
    const dish = await soldOutDish(v2._id, 'V2 Dosa');

    const body = await callResetAllStock(v2._id);

    assert.equal(body.modifiedCount, 0);
    assert.equal(body.skipped, true, 'the caller must be able to see it did nothing');
    const after = await reload(dish._id);
    assert.equal(after.isAvailable, false);
    assert.equal(after.unavailableReason, 'sold_out');
    assert.equal(after.stockRemaining, 0);
  });

  it('(k) the manual "reset all stock" endpoint still resets a legacy outlet', async () => {
    // The other half again: the guard must not disarm the endpoint for the
    // outlets it is actually for.
    const legacy = await outlet('Legacy');
    const dish = await soldOutDish(legacy._id, 'Dosa');

    const body = await callResetAllStock(legacy._id);

    assert.equal(body.modifiedCount, 1);
    assert.equal(body.skipped, undefined);
    const after = await reload(dish._id);
    assert.equal(after.isAvailable, true);
    assert.equal(after.stockRemaining, 10);
    assert.equal(after.unavailableReason ?? null, null);
  });
});
