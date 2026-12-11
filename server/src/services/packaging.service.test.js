/**
 * TDD tests for packaging.service.js
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/packaging.service.test.js
 *
 * Uses dependency injection (_updateStock param) to spy without mock.module.
 */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

import { deductPackaging, restorePackaging } from './packaging.service.js';
import PackagingRule from '../models/PackagingRule.js';

let mongod;

const restaurantId = new mongoose.Types.ObjectId();
const cornDogId = new mongoose.Types.ObjectId();
const otherId = new mongoose.Types.ObjectId();
const bagId = new mongoose.Types.ObjectId();
const boxId = new mongoose.Types.ObjectId();
const forkId = new mongoose.Types.ObjectId();
const stickId = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await PackagingRule.deleteMany({});
});

async function seedRules() {
  await PackagingRule.create([
    {
      restaurantId,
      name: 'Bill bag',
      scope: 'bill',
      match: null,
      items: [{ ingredientId: bagId, quantity: 1 }],
      active: true,
    },
    {
      restaurantId,
      name: 'Delivery box+fork',
      scope: 'order_type',
      match: 'delivery',
      items: [
        { ingredientId: boxId, quantity: 1 },
        { ingredientId: forkId, quantity: 1 },
      ],
      active: true,
    },
    {
      restaurantId,
      name: 'Corn dog stick',
      scope: 'dish',
      match: String(cornDogId),
      items: [{ ingredientId: stickId, quantity: 1 }],
      active: true,
    },
  ]);
}

const deliveryOrder = {
  _id: new mongoose.Types.ObjectId(),
  orderType: 'delivery',
  items: [
    { menuItemId: cornDogId, quantity: 3 },
    { menuItemId: otherId, quantity: 1 },
  ],
};

// Spy factory
function makeSpy() {
  const calls = [];
  const fn = async (restaurantId, updates, meta) => {
    calls.push({ restaurantId, updates, meta });
    return { affectedMenuItemIds: [], changes: [] };
  };
  fn.calls = calls;
  return fn;
}

function throwingSpy() {
  const fn = async () => { throw new Error('simulated stock error'); };
  return fn;
}

test('deductPackaging — bag×1, box×1, fork×1, stick×3 for delivery with corn dogs', async () => {
  await seedRules();
  const spy = makeSpy();

  await deductPackaging(deliveryOrder, restaurantId, { performedBy: 'user1' }, spy);

  assert.equal(spy.calls.length, 1, 'updateIngredientStock called exactly once');

  const { updates, meta } = spy.calls[0];
  const deltaMap = {};
  for (const u of updates) deltaMap[String(u.ingredientId)] = u.delta;

  assert.equal(deltaMap[String(bagId)], -1, 'bag: -1 (bill rule)');
  assert.equal(deltaMap[String(boxId)], -1, 'box: -1 (order_type delivery)');
  assert.equal(deltaMap[String(forkId)], -1, 'fork: -1 (order_type delivery)');
  assert.equal(deltaMap[String(stickId)], -3, 'stick: -3 (3 corn dogs × 1 stick)');
  assert.equal(updates.length, 4, '4 unique ingredient deltas');

  assert.equal(meta.source, 'order');
  assert.equal(meta.referenceType, 'order');
  assert.deepEqual(meta.referenceId, deliveryOrder._id);
  assert.equal(meta.performedBy, 'user1');
});

test('restorePackaging — re-adds bag+1, box+1, fork+1, stick+3 on cancel', async () => {
  await seedRules();
  const spy = makeSpy();

  await restorePackaging(deliveryOrder, restaurantId, { performedBy: 'user1' }, spy);

  assert.equal(spy.calls.length, 1);
  const { updates } = spy.calls[0];
  const deltaMap = {};
  for (const u of updates) deltaMap[String(u.ingredientId)] = u.delta;

  assert.equal(deltaMap[String(bagId)], 1, 'bag: +1');
  assert.equal(deltaMap[String(boxId)], 1, 'box: +1');
  assert.equal(deltaMap[String(forkId)], 1, 'fork: +1');
  assert.equal(deltaMap[String(stickId)], 3, 'stick: +3');
});

test('deductPackaging — no rules → updateIngredientStock NOT called', async () => {
  const spy = makeSpy();
  await deductPackaging(deliveryOrder, restaurantId, {}, spy);
  assert.equal(spy.calls.length, 0, 'no call when no active rules');
});

test('deductPackaging — dine_in order skips delivery order_type rule; only bill rule applies', async () => {
  await seedRules();
  const spy = makeSpy();

  const dineInOrder = {
    _id: new mongoose.Types.ObjectId(),
    orderType: 'dine_in',
    items: [{ menuItemId: otherId, quantity: 2 }],
  };

  await deductPackaging(dineInOrder, restaurantId, {}, spy);

  assert.equal(spy.calls.length, 1);
  const { updates } = spy.calls[0];
  assert.equal(updates.length, 1, 'only bag from bill rule');
  assert.equal(String(updates[0].ingredientId), String(bagId));
  assert.equal(updates[0].delta, -1);
});

// ── Dish-scope variant + orderType conditions (Radhe Desserts packaging) ──
const bowlCakeId = new mongoose.Types.ObjectId();
const waffleId = new mongoose.Types.ObjectId();
const smallBowlId = new mongoose.Types.ObjectId();
const mediumBowlId = new mongoose.Types.ObjectId();
const wafflePlateId = new mongoose.Types.ObjectId();

async function seedConditionRules() {
  await PackagingRule.create([
    { restaurantId, name: 'Bowl cake S', scope: 'dish', match: String(bowlCakeId),
      variantMatch: 'small', items: [{ ingredientId: smallBowlId, quantity: 1 }], active: true },
    { restaurantId, name: 'Bowl cake M', scope: 'dish', match: String(bowlCakeId),
      variantMatch: 'medium', items: [{ ingredientId: mediumBowlId, quantity: 1 }], active: true },
    { restaurantId, name: 'Waffle dine-in plate', scope: 'dish', match: String(waffleId),
      orderTypeMatch: 'dine_in', items: [{ ingredientId: wafflePlateId, quantity: 1 }], active: true },
    { restaurantId, name: 'Waffle delivery bowl', scope: 'dish', match: String(waffleId),
      orderTypeMatch: 'delivery', items: [{ ingredientId: smallBowlId, quantity: 1 }], active: true },
  ]);
}

test('variant condition — Small bowl-cake deducts small bowl only, Medium deducts medium bowl only', async () => {
  await seedConditionRules();
  const spy = makeSpy();
  const order = {
    _id: new mongoose.Types.ObjectId(), orderType: 'dine_in',
    items: [
      { menuItemId: bowlCakeId, variantKey: 'small', quantity: 2 },
      { menuItemId: bowlCakeId, variantKey: 'medium', quantity: 1 },
    ],
  };
  await deductPackaging(order, restaurantId, {}, spy);
  const d = {};
  for (const u of spy.calls[0].updates) d[String(u.ingredientId)] = u.delta;
  assert.equal(d[String(smallBowlId)], -2, 'small bowl: -2 (2 small bowl-cakes)');
  assert.equal(d[String(mediumBowlId)], -1, 'medium bowl: -1 (1 medium bowl-cake)');
  assert.equal(spy.calls[0].updates.length, 2, 'exactly small + medium bowls');
});

test('orderType condition — waffle deducts waffle plate on dine_in, small bowl on delivery', async () => {
  await seedConditionRules();
  const spyDine = makeSpy();
  await deductPackaging({ _id: new mongoose.Types.ObjectId(), orderType: 'dine_in',
    items: [{ menuItemId: waffleId, quantity: 2 }] }, restaurantId, {}, spyDine);
  const dd = {};
  for (const u of spyDine.calls[0].updates) dd[String(u.ingredientId)] = u.delta;
  assert.equal(dd[String(wafflePlateId)], -2, 'dine-in: waffle plate -2');
  assert.equal(dd[String(smallBowlId)], undefined, 'dine-in: no small bowl');

  const spyDel = makeSpy();
  await deductPackaging({ _id: new mongoose.Types.ObjectId(), orderType: 'delivery',
    items: [{ menuItemId: waffleId, quantity: 3 }] }, restaurantId, {}, spyDel);
  const de = {};
  for (const u of spyDel.calls[0].updates) de[String(u.ingredientId)] = u.delta;
  assert.equal(de[String(smallBowlId)], -3, 'delivery: small bowl -3');
  assert.equal(de[String(wafflePlateId)], undefined, 'delivery: no waffle plate');
});

test('deductPackaging — internal error does NOT propagate (non-fatal)', async () => {
  await seedRules();
  await assert.doesNotReject(
    () => deductPackaging(deliveryOrder, restaurantId, {}, throwingSpy()),
    'deductPackaging must swallow errors'
  );
});

test('restorePackaging — internal error does NOT propagate (non-fatal)', async () => {
  await seedRules();
  await assert.doesNotReject(
    () => restorePackaging(deliveryOrder, restaurantId, {}, throwingSpy()),
    'restorePackaging must swallow errors'
  );
});
