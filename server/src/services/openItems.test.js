/**
 * Open items — a dish the menu does not have, rung by typed name and price.
 *
 * The whole feature turns on trusting a client-supplied price, which is exactly
 * what the public order endpoint must never do. It is safe here because every
 * caller of buildOrderItems is an authenticated staff punch, the outlet has to be
 * granted the flag, and the line is stamped so it can be audited afterwards.
 *
 * Spec: docs/superpowers/specs/2026-08-22-open-items-design.md
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildOrderItems } from './orderItems.service.js';

/**
 * A real (empty) database, not a stub. buildOrderItems reaches out for active
 * price-override offers BEFORE it walks the lines, so a fake restaurantId throws
 * a CastError long before any of this file's assertions are reached.
 */
let mongoServer;
let RID;
before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  RID = new mongoose.Types.ObjectId();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

const restaurant = (openItems) => ({
  _id: RID,
  flags: openItems ? { openItems: true } : {},
  settings: { gstRatePercent: 5 },
});
const build = (lines, opts = {}) => buildOrderItems({
  restaurant: restaurant(opts.openItems !== false),
  restaurantId: RID,
  items: lines,
  menuItems: [],
  actorId: opts.actorId ?? null,
});
const OPEN = { isOpenItem: true, name: 'Wafer packet', price: 20, quantity: 1 };

describe('open items', () => {
  test('an open line becomes a real order line, priced as typed', async () => {
    const { orderItems, subtotal } = await build([OPEN]);
    assert.equal(orderItems.length, 1);
    assert.equal(orderItems[0].name, 'Wafer packet');
    assert.equal(orderItems[0].price, 20);
    assert.equal(orderItems[0].menuItemId, null);
    assert.equal(orderItems[0].isOpenItem, true);
    assert.equal(subtotal, 20);
  });

  test('an open line is exempt from GST — a typed line has no fixed price to have tax baked into', async () => {
    const { orderItems } = await build([OPEN]);
    assert.equal(orderItems[0].taxExempt, true);
  });

  test('quantity multiplies into the subtotal', async () => {
    const { subtotal } = await build([{ ...OPEN, quantity: 3 }]);
    assert.equal(subtotal, 60);
  });

  test('REFUSED when the outlet does not have the flag', async () => {
    await assert.rejects(
      () => build([OPEN], { openItems: false }),
      (e) => e.status === 403 && /not enabled/i.test(e.message),
    );
  });

  test('REFUSED with no name — an unnamed line is unreadable on a bill', async () => {
    await assert.rejects(
      () => build([{ ...OPEN, name: '   ' }]),
      (e) => e.status === 400 && /needs a name/i.test(e.message),
    );
  });

  test('REFUSED at zero or below — a free line is a comp, and comps are audited', async () => {
    for (const price of [0, -5, 'abc', null]) {
      await assert.rejects(
        () => build([{ ...OPEN, price }]),
        (e) => e.status === 400 && /above zero/i.test(e.message),
        `price ${JSON.stringify(price)} should be refused`,
      );
    }
  });

  test('stamps who rang it — a typed price is only as safe as its trail', async () => {
    const { orderItems } = await build([OPEN], { actorId: 'staff-42' });
    assert.equal(orderItems[0].openItemBy, 'staff-42');
  });

  test('quantity is clamped to 1..99 rather than trusted', async () => {
    assert.equal((await build([{ ...OPEN, quantity: 500 }])).orderItems[0].quantity, 99);
    assert.equal((await build([{ ...OPEN, quantity: 0 }])).orderItems[0].quantity, 1);
  });

  test('name and note are truncated, not rejected', async () => {
    const { orderItems } = await build([{ ...OPEN, name: 'x'.repeat(400), instructions: 'y'.repeat(400) }]);
    assert.equal(orderItems[0].name.length, 120);
    assert.equal(orderItems[0].instructions.length, 140);
  });

  test('carries no prep time — there is no recipe to time or to deduct', async () => {
    const { prepTimes } = await build([OPEN]);
    assert.deepEqual(prepTimes, [{ prepTime: 0 }]);
  });

  test('a line WITHOUT the flag is not an open item, whatever else it carries', async () => {
    // The old service-item shape — a name and a price but no isOpenItem. It must
    // never be priced from the body. It falls through to the menu lookup, finds
    // nothing, and is dropped; being the only line, the punch is then refused
    // outright rather than saved as an empty order.
    await assert.rejects(
      () => build([{ name: 'Free biryani', price: 0, quantity: 1 }]),
      (e) => e.status === 400 && /No valid items/i.test(e.message),
    );
  });

  test('an unflagged name+price line cannot ride along with a real one', async () => {
    const mid = new mongoose.Types.ObjectId();
    const { orderItems, subtotal } = await buildOrderItems({
      restaurant: restaurant(true),
      restaurantId: RID,
      items: [
        { menuItemId: mid, quantity: 1 },
        { name: 'Free biryani', price: 0, quantity: 1 },
      ],
      menuItems: [{ _id: mid, name: 'Chai', price: 30, category: 'Drinks', isAvailable: true }],
    });
    assert.equal(orderItems.length, 1, 'only the menu line survives');
    assert.equal(subtotal, 30);
  });

  test('open and menu lines coexist in one punch', async () => {
    const mid = new mongoose.Types.ObjectId();
    const menuItems = [{ _id: mid, name: 'Chai', price: 30, category: 'Drinks', isAvailable: true }];
    const { orderItems, subtotal } = await buildOrderItems({
      restaurant: restaurant(true),
      restaurantId: RID,
      items: [{ menuItemId: mid, quantity: 2 }, OPEN],
      menuItems,
    });
    assert.equal(orderItems.length, 2);
    assert.equal(subtotal, 30 * 2 + 20);
    assert.equal(orderItems.filter((i) => i.isOpenItem).length, 1);
  });
});
