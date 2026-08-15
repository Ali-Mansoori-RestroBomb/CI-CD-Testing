import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, MenuItem, Order, mod;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'aggItemsTest' });
  MenuItem = (await import('../../models/MenuItem.js')).default;
  Order = (await import('../../models/Order.js')).default;
  mod = await import('./aggregatorItems.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => { await Promise.all([MenuItem.deleteMany({}), Order.deleteMany({})]); });

describe('resolveAggregatorItems', () => {
  it('(a) maps a swiggy item id to its menu item', async () => {
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-123' },
    });
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [{ name: 'Dosa', quantity: 2, externalItemId: 'SW-123' }], RID, 'swiggy',
    );
    assert.equal(unmapped.length, 0);
    assert.equal(String(items[0].menuItemId), String(mi._id));
    assert.equal(items[0].quantity, 2);
  });

  it('(b) maps zomato through its own field', async () => {
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Idli', price: 60, category: 'Mains',
      externalIds: { zomatoItemId: 'ZO-9' },
    });
    const { items } = await mod.resolveAggregatorItems(
      [{ name: 'Idli', quantity: 1, externalItemId: 'ZO-9' }], RID, 'zomato',
    );
    assert.equal(String(items[0].menuItemId), String(mi._id));
  });

  it('(c) does NOT cross vendors — a swiggy id must not match a zomato mapping', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Idli', price: 60, category: 'Mains',
      externalIds: { zomatoItemId: 'X-1' },
    });
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [{ name: 'Idli', quantity: 1, externalItemId: 'X-1' }], RID, 'swiggy',
    );
    assert.equal(items.length, 0);
    assert.equal(unmapped.length, 1);
  });

  it('(d) an unmapped item is reported, not silently dropped', async () => {
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [{ name: 'Mystery', quantity: 3, externalItemId: 'NOPE' }], RID, 'swiggy',
    );
    assert.equal(items.length, 0);
    assert.equal(unmapped.length, 1);
    assert.equal(unmapped[0].externalItemId, 'NOPE');
    assert.equal(unmapped[0].name, 'Mystery');
  });

  it('(e) a mixed order resolves what it can and reports the rest', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-1' },
    });
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [
        { name: 'Dosa', quantity: 1, externalItemId: 'SW-1' },
        { name: 'Ghost', quantity: 1, externalItemId: 'SW-2' },
      ],
      RID, 'swiggy',
    );
    assert.equal(items.length, 1);
    assert.equal(unmapped.length, 1);
  });

  it('(f) an unknown vendor resolves nothing rather than guessing', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-1' },
    });
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [{ name: 'Dosa', quantity: 1, externalItemId: 'SW-1' }], RID, 'ubereats',
    );
    assert.equal(items.length, 0);
    assert.equal(unmapped.length, 1);
  });

  it('(g) one outlet cannot resolve against another outlet mapping', async () => {
    const otherRid = new mongoose.Types.ObjectId();
    await MenuItem.create({
      restaurantId: otherRid, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-SHARED' },
    });
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [{ name: 'Dosa', quantity: 1, externalItemId: 'SW-SHARED' }], RID, 'swiggy',
    );
    assert.equal(items.length, 0);
    assert.equal(unmapped.length, 1);
  });

  it('(h) keeps the rest of a HYDRATED line — name, price, modifiers survive resolution', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-1' },
    });
    // Deliberately a real Mongoose subdocument, not a plain object. Spreading a
    // subdocument yields $__parent / $__ / _doc / $isNew and none of the real
    // fields, so a plain-object version of this test certifies only the
    // deduction shape and gives false assurance about every call site that
    // passes `order.items`. This slice has hit that trap three times.
    const order = await Order.create({
      restaurantId: RID, orderType: 'delivery', status: 'pending_approval',
      items: [{
        name: 'Dosa', quantity: 1, price: 90, externalItemId: 'SW-1',
        variantKey: 'full', variantLabel: 'Full',
        selectedModifiers: [{ label: 'Extra Ghee', price: 10 }],
      }],
    });

    const { items } = await mod.resolveAggregatorItems(order.items, RID, 'swiggy');

    assert.equal(items[0].name, 'Dosa');
    assert.equal(items[0].price, 90);
    assert.equal(items[0].quantity, 1);
    assert.equal(items[0].variantKey, 'full');
    assert.equal(items[0].variantLabel, 'Full');
    assert.equal(items[0].selectedModifiers?.[0]?.label, 'Extra Ghee');
    assert.equal(items[0].externalItemId, 'SW-1');
    assert.equal(Object.keys(items[0]).some((k) => k.startsWith('$')), false,
      'no Mongoose internals leaked in place of the real fields');
  });

  it('(l) a 0-quantity line stays 0 rather than becoming 1', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-1' },
    });
    const { items } = await mod.resolveAggregatorItems(
      [{ name: 'Dosa', quantity: 0, externalItemId: 'SW-1' }], RID, 'swiggy',
    );
    assert.equal(items[0].quantity, 0);
  });

  it('(m) two menu items sharing one external id is visible, not a silent last-write-wins', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-DUP' },
    });
    await MenuItem.create({
      restaurantId: RID, name: 'Dosa (old)', price: 80, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-DUP' },
    });

    const warnings = [];
    const realWarn = console.warn;
    console.warn = (...a) => warnings.push(a.join(' '));
    let items;
    try {
      ({ items } = await mod.resolveAggregatorItems(
        [{ name: 'Dosa', quantity: 1, externalItemId: 'SW-DUP' }], RID, 'swiggy',
      ));
    } finally {
      console.warn = realWarn;
    }

    assert.equal(items.length, 1, 'the line still resolves — one mapping is used, not none');
    assert.equal(warnings.length, 1, 'and the ambiguity is reported rather than decided by document order');
    assert.match(warnings[0], /SW-DUP/);
  });

  it('(i) a line with no externalItemId is unmapped, not matched to a blank mapping', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
    });
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [{ name: 'Dosa', quantity: 1 }], RID, 'swiggy',
    );
    assert.equal(items.length, 0);
    assert.equal(unmapped.length, 1);
    assert.equal(unmapped[0].externalItemId, null);
  });

  it('(j) a missing quantity defaults to 1 rather than deducting nothing', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-1' },
    });
    const { items } = await mod.resolveAggregatorItems(
      [{ name: 'Dosa', externalItemId: 'SW-1' }], RID, 'swiggy',
    );
    assert.equal(items[0].quantity, 1);
  });

  it('(k) empty / absent input is not an error', async () => {
    assert.deepEqual(await mod.resolveAggregatorItems([], RID, 'swiggy'), { items: [], unmapped: [] });
    assert.deepEqual(await mod.resolveAggregatorItems(undefined, RID, 'swiggy'), { items: [], unmapped: [] });
  });
});
