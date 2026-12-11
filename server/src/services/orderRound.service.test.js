/**
 * addRoundToOrder — Flash POS "continue order" tabs.
 *
 * One token = one Order = one bill: a later round appends to the SAME order,
 * so settleCounterOrder never has to close several orders as one bill.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('addRoundToOrder', () => {
  let mongoServer, Restaurant, MenuItem, Order, addRoundToOrder, restaurant, menuItem;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ addRoundToOrder } = await import('./orderRound.service.js'));
    await Order.init();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Flash Cafe',
      slug: 'flash-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata', fastOrderMode: 'takeaway' },
    });
    menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Chai',
      price: 20,
      isAvailable: true,
      category: 'Beverages',
    });
  });

  const openToken = (over = {}) => Order.create({
    restaurantId: restaurant._id,
    orderType: 'counter',
    tableType: 'counter',
    isTakeaway: true,
    items: [{ menuItemId: menuItem._id, name: 'Chai', price: 20, quantity: 1 }],
    subtotal: 20,
    total: 20,
    status: 'received',
    ...over,
  });

  test('appends the round, stamps roundSeq and grows the bill', async () => {
    const o = await openToken();
    const tokenBefore = o.tokenNumber;

    const { order, addedItems, roundSeq } = await addRoundToOrder(o, restaurant.toObject(), {
      items: [{ menuItemId: menuItem._id, quantity: 2 }],
    });

    assert.equal(roundSeq, 2);
    assert.equal(addedItems.length, 1);
    assert.equal(order.items.length, 2);
    assert.equal(order.items[1].roundSeq, 2);
    assert.equal(order.subtotal, 60);
    assert.equal(order.total, 60);
    assert.equal(order.tokenNumber, tokenBefore, 'token number never changes');
    assert.equal(order.orderNumber, o.orderNumber, 'order number never changes');
  });

  test('a third round keeps climbing the same bill', async () => {
    const o = await openToken();
    await addRoundToOrder(o, restaurant.toObject(), { items: [{ menuItemId: menuItem._id, quantity: 1 }] });
    const { order, roundSeq } = await addRoundToOrder(o, restaurant.toObject(), {
      items: [{ menuItemId: menuItem._id, quantity: 1 }],
    });

    assert.equal(roundSeq, 3);
    assert.equal(order.items.length, 3);
    assert.equal(order.total, 60);
  });

  test('resets a ready order back to received so the kitchen sees the round', async () => {
    const o = await openToken({ status: 'ready', readyAt: new Date() });

    const { order } = await addRoundToOrder(o, restaurant.toObject(), {
      items: [{ menuItemId: menuItem._id, quantity: 1 }],
    });

    assert.equal(order.status, 'received');
    assert.equal(order.readyAt, undefined);
  });

  test('leaves a still-preparing order alone', async () => {
    const o = await openToken({ status: 'preparing' });

    const { order } = await addRoundToOrder(o, restaurant.toObject(), {
      items: [{ menuItemId: menuItem._id, quantity: 1 }],
    });

    assert.equal(order.status, 'preparing');
  });

  test('refuses a settled token with 409', async () => {
    const o = await openToken({ payment: { status: 'paid' } });

    await assert.rejects(
      () => addRoundToOrder(o, restaurant.toObject(), { items: [{ menuItemId: menuItem._id, quantity: 1 }] }),
      (e) => e.status === 409,
    );
  });

  test('refuses a dine-in order with 409', async () => {
    const o = await Order.create({
      restaurantId: restaurant._id,
      orderType: 'dine_in',
      items: [{ menuItemId: menuItem._id, name: 'Chai', price: 20, quantity: 1 }],
      subtotal: 20,
      total: 20,
      status: 'received',
    });

    await assert.rejects(
      () => addRoundToOrder(o, restaurant.toObject(), { items: [{ menuItemId: menuItem._id, quantity: 1 }] }),
      (e) => e.status === 409,
    );
  });

  test('refuses a cancelled order with 409', async () => {
    const o = await openToken({ status: 'cancelled' });

    await assert.rejects(
      () => addRoundToOrder(o, restaurant.toObject(), { items: [{ menuItemId: menuItem._id, quantity: 1 }] }),
      (e) => e.status === 409,
    );
  });

  test('refuses an empty round with 400', async () => {
    const o = await openToken();

    await assert.rejects(
      () => addRoundToOrder(o, restaurant.toObject(), { items: [] }),
      (e) => e.status === 400,
    );
  });

  test('recomputes percentage preset charges over the grown subtotal', async () => {
    restaurant.settings.charges = [{ name: 'Service', type: 'percent', value: 10, enabled: true, autoApplyTo: 'all' }];
    await restaurant.save();
    const o = await openToken({ charges: [{ name: 'Service', amount: 2, source: 'preset' }] });

    const { order } = await addRoundToOrder(o, restaurant.toObject(), {
      items: [{ menuItemId: menuItem._id, quantity: 1 }],
    });

    // subtotal is now 40 → 10% service = 4, not the stale 2
    const service = order.charges.find((c) => c.name === 'Service');
    assert.equal(service.amount, 4);
    assert.equal(order.total, 44);
  });

  describe('preset charges follow the order the token was punched as', () => {
    // Benne Podi: a packaging slab set to apply to takeaway only.
    const packaging = { name: 'Packaging', type: 'slab', value: 0, enabled: true, autoApplyTo: 'takeaway',
      slabs: [{ upTo: 100, amount: 10 }, { upTo: 2000, amount: 20 }] };
    const dineInOnly = { name: 'Table service', type: 'flat', value: 5, enabled: true, autoApplyTo: 'dine_in' };

    beforeEach(async () => {
      restaurant.settings.charges = [packaging, dineInOnly];
      await restaurant.save();
    });

    test('a kiosk dine-in token gets no takeaway charge when the captain adds a round', async () => {
      const o = await openToken({ intake: 'kiosk', isTakeaway: false,
        charges: [{ name: 'Table service', amount: 5, source: 'preset' }], total: 25 });

      const { order } = await addRoundToOrder(o, restaurant.toObject(), {
        items: [{ menuItemId: menuItem._id, quantity: 1 }],
      });

      assert.deepEqual(order.charges.map((c) => c.name), ['Table service']);
      assert.equal(order.total, 45, '2 x Chai 20 + table service 5, no packaging');
    });

    test('a kiosk takeaway token keeps its packaging, re-slabbed on the new subtotal', async () => {
      const o = await openToken({ intake: 'kiosk', isTakeaway: true,
        charges: [{ name: 'Packaging', amount: 10, source: 'preset' }], total: 30 });

      const { order } = await addRoundToOrder(o, restaurant.toObject(), {
        items: [{ menuItemId: menuItem._id, quantity: 5 }],
      });

      assert.deepEqual(order.charges.map((c) => [c.name, c.amount]), [['Packaging', 20]]);
      assert.equal(order.total, 140);
    });

    test('a staff-punched counter token is unchanged: it was charged as takeaway at punch', async () => {
      const o = await openToken({ intake: 'pos', isTakeaway: false,
        charges: [{ name: 'Packaging', amount: 10, source: 'preset' }], total: 30 });

      const { order } = await addRoundToOrder(o, restaurant.toObject(), {
        items: [{ menuItemId: menuItem._id, quantity: 1 }],
      });

      assert.deepEqual(order.charges.map((c) => c.name), ['Packaging']);
    });
  });

  test('a voided line stays out of the recomputed bill', async () => {
    const o = await openToken();
    o.items[0].billAdjustment = { voided: true, reason: 'other' };
    o.markModified('items');
    await o.save();

    const { order } = await addRoundToOrder(o, restaurant.toObject(), {
      items: [{ menuItemId: menuItem._id, quantity: 1 }],
    });

    assert.equal(order.total, 20, 'only the new round counts');
  });
});
