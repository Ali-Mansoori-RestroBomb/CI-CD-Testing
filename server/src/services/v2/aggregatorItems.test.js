import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, MenuItem, mod;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'aggItemsTest' });
  MenuItem = (await import('../../models/MenuItem.js')).default;
  mod = await import('./aggregatorItems.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => { await MenuItem.deleteMany({}); });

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

  it('(h) keeps the rest of the line — name, price, modifiers survive resolution', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-1' },
    });
    const { items } = await mod.resolveAggregatorItems(
      [{
        name: 'Dosa', quantity: 1, price: 90, externalItemId: 'SW-1',
        selectedModifiers: [{ label: 'Extra Ghee' }],
      }],
      RID, 'swiggy',
    );
    assert.equal(items[0].name, 'Dosa');
    assert.equal(items[0].price, 90);
    assert.deepEqual(items[0].selectedModifiers, [{ label: 'Extra Ghee' }]);
    assert.equal(items[0].externalItemId, 'SW-1');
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
