import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem;
let resolveAppliedOffer;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  await import('../models/Offer.js');
  await import('../models/MenuItem.js');
  await import('../models/Restaurant.js');
  ({ resolveAppliedOffer } = await import('./offer.service.js'));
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

function makeOffer(restaurantId, override = {}) {
  const now = Date.now();
  const Offer = mongoose.model('Offer');
  return Offer.create({
    restaurantId,
    label: 'Test Offer',
    type: 'percentage',
    value: 20,
    isActive: true,
    startAt: new Date(now - 1000 * 60 * 60),
    endAt: new Date(now + 1000 * 60 * 60),
    ...override,
  });
}

function fakeRestaurantId() {
  return new mongoose.Types.ObjectId();
}

describe('resolveAppliedOffer', () => {
  it('percentage 20% on subtotal 500 → discountAmount 100', async () => {
    const rid = fakeRestaurantId();
    const offer = await makeOffer(rid, { type: 'percentage', value: 20 });
    const result = await resolveAppliedOffer({
      restaurantId: rid,
      offerId: offer._id,
      items: [],
      subtotal: 500,
    });
    assert.equal(result.discountAmount, 100);
    assert.equal(result.appliedOffer.discountAmount, 100);
    assert.ok(result.appliedOffer.label);
    assert.ok(result.appliedOffer.offerId);
  });

  it('price_override offer (value undefined) → discountAmount 0, never NaN', async () => {
    const rid = fakeRestaurantId();
    const offer = await makeOffer(rid, { type: 'price_override', value: undefined });
    const result = await resolveAppliedOffer({
      restaurantId: rid,
      offerId: offer._id,
      items: [],
      subtotal: 500,
    });
    assert.equal(result.discountAmount, 0);
    assert.equal(Number.isNaN(result.discountAmount), false);
    assert.equal(Number.isNaN(result.appliedOffer.discountAmount), false);
  });

  it('fixed ₹100 on subtotal 500 → discountAmount 100', async () => {
    const rid = fakeRestaurantId();
    const offer = await makeOffer(rid, { type: 'fixed', value: 100 });
    const result = await resolveAppliedOffer({
      restaurantId: rid,
      offerId: offer._id,
      items: [],
      subtotal: 500,
    });
    assert.equal(result.discountAmount, 100);
  });

  it('fixed ₹600 capped to subtotal 500', async () => {
    const rid = fakeRestaurantId();
    const offer = await makeOffer(rid, { type: 'fixed', value: 600 });
    const result = await resolveAppliedOffer({
      restaurantId: rid,
      offerId: offer._id,
      items: [],
      subtotal: 500,
    });
    assert.equal(result.discountAmount, 500);
  });

  it('combo offer → comboItemTotal − comboPrice', async () => {
    const rid = fakeRestaurantId();
    const itemId1 = new mongoose.Types.ObjectId();
    const itemId2 = new mongoose.Types.ObjectId();
    const offer = await makeOffer(rid, {
      type: 'combo',
      value: undefined,
      comboItems: [
        { itemId: itemId1, qty: 1, name: 'Burger' },
        { itemId: itemId2, qty: 1, name: 'Fries' },
      ],
      comboPrice: 150,
    });
    const items = [
      { menuItemId: itemId1, price: 120, quantity: 1 },
      { menuItemId: itemId2, price: 80, quantity: 1 },
    ];
    const result = await resolveAppliedOffer({
      restaurantId: rid,
      offerId: offer._id,
      items,
      subtotal: 200,
    });
    // comboItemTotal = 120*1 + 80*1 = 200; comboPrice = 150; discount = 50
    assert.equal(result.discountAmount, 50);
  });

  it('combo offer × 4 complete sets → discount multiplied (9 Teas ORD-1421 repro)', async () => {
    const rid = fakeRestaurantId();
    const toastId = new mongoose.Types.ObjectId();
    const chaiId = new mongoose.Types.ObjectId();
    const offer = await makeOffer(rid, {
      type: 'combo',
      value: undefined,
      comboItems: [
        { itemId: toastId, qty: 1, name: 'Lehsuniya Toast' },
        { itemId: chaiId, qty: 1, name: 'Masala Maar Ke' },
      ],
      comboPrice: 49,
    });
    const items = [
      { menuItemId: toastId, price: 70, quantity: 4 },
      { menuItemId: chaiId, price: 15, quantity: 4 },
    ];
    const result = await resolveAppliedOffer({
      restaurantId: rid,
      offerId: offer._id,
      items,
      subtotal: 340,
    });
    // one set = 70 + 15 = 85 → 85 − 49 = 36; 4 complete sets → 144
    assert.equal(result.discountAmount, 144);
  });

  it('combo multiplier limited by the scarcest item (4 toast + 2 chai → 2 sets)', async () => {
    const rid = fakeRestaurantId();
    const toastId = new mongoose.Types.ObjectId();
    const chaiId = new mongoose.Types.ObjectId();
    const offer = await makeOffer(rid, {
      type: 'combo',
      value: undefined,
      comboItems: [
        { itemId: toastId, qty: 1, name: 'Toast' },
        { itemId: chaiId, qty: 1, name: 'Chai' },
      ],
      comboPrice: 49,
    });
    const items = [
      { menuItemId: toastId, price: 70, quantity: 4 },
      { menuItemId: chaiId, price: 15, quantity: 2 },
    ];
    const result = await resolveAppliedOffer({
      restaurantId: rid,
      offerId: offer._id,
      items,
      subtotal: 310,
    });
    assert.equal(result.discountAmount, 72);
  });

  it('combo counts the same item split across cart lines (9 Teas ORD-1420 repro)', async () => {
    const rid = fakeRestaurantId();
    const toastId = new mongoose.Types.ObjectId();
    const chaiId = new mongoose.Types.ObjectId();
    const offer = await makeOffer(rid, {
      type: 'combo',
      value: undefined,
      comboItems: [
        { itemId: toastId, qty: 2, name: 'Toast' },
        { itemId: chaiId, qty: 1, name: 'Chai' },
      ],
      comboPrice: 120,
    });
    // Toast requirement (qty 2) is met only when the two 1-qty lines are summed.
    const items = [
      { menuItemId: toastId, price: 70, quantity: 1 },
      { menuItemId: toastId, price: 70, quantity: 1 },
      { menuItemId: chaiId, price: 15, quantity: 1 },
    ];
    const result = await resolveAppliedOffer({
      restaurantId: rid,
      offerId: offer._id,
      items,
      subtotal: 155,
    });
    // set = 70×2 + 15 = 155 → 155 − 120 = 35
    assert.equal(result.discountAmount, 35);
  });

  it('itemIds-scoped: discount computed only on matching items subtotal', async () => {
    const rid = fakeRestaurantId();
    const scopedItemId = new mongoose.Types.ObjectId();
    const otherItemId = new mongoose.Types.ObjectId();
    // 50% only on scopedItem
    const offer = await makeOffer(rid, {
      type: 'percentage',
      value: 50,
      itemIds: [scopedItemId],
    });
    const items = [
      { menuItemId: scopedItemId, price: 200, quantity: 1 },
      { menuItemId: otherItemId, price: 300, quantity: 1 },
    ];
    const result = await resolveAppliedOffer({
      restaurantId: rid,
      offerId: offer._id,
      items,
      subtotal: 500,
    });
    // applicableSubtotal = 200; 50% = 100
    assert.equal(result.discountAmount, 100);
  });

  it('minOrderAmount 800 with subtotal 500 → throws 400', async () => {
    const rid = fakeRestaurantId();
    const offer = await makeOffer(rid, { type: 'fixed', value: 50, minOrderAmount: 800 });
    await assert.rejects(
      () => resolveAppliedOffer({ restaurantId: rid, offerId: offer._id, items: [], subtotal: 500 }),
      (err) => {
        assert.equal(err.status, 400);
        assert.ok(err.message.includes('800'));
        return true;
      }
    );
  });

  it('inactive offer → throws 400', async () => {
    const rid = fakeRestaurantId();
    const offer = await makeOffer(rid, { isActive: false });
    await assert.rejects(
      () => resolveAppliedOffer({ restaurantId: rid, offerId: offer._id, items: [], subtotal: 500 }),
      (err) => {
        assert.equal(err.status, 400);
        return true;
      }
    );
  });

  it('outside endAt (expired) → throws 400', async () => {
    const rid = fakeRestaurantId();
    const now = Date.now();
    const offer = await makeOffer(rid, {
      startAt: new Date(now - 1000 * 60 * 60 * 3),
      endAt: new Date(now - 1000 * 60 * 60 * 2),
    });
    await assert.rejects(
      () => resolveAppliedOffer({ restaurantId: rid, offerId: offer._id, items: [], subtotal: 500 }),
      (err) => {
        assert.equal(err.status, 400);
        return true;
      }
    );
  });

  it('over maxUses → throws 400', async () => {
    const rid = fakeRestaurantId();
    const offer = await makeOffer(rid, { maxUses: 5, usageCount: 5 });
    await assert.rejects(
      () => resolveAppliedOffer({ restaurantId: rid, offerId: offer._id, items: [], subtotal: 500 }),
      (err) => {
        assert.equal(err.status, 400);
        assert.ok(err.message.includes('usage limit'));
        return true;
      }
    );
  });

  it('resolve by offerCode (trim whitespace)', async () => {
    const rid = fakeRestaurantId();
    await makeOffer(rid, { type: 'fixed', value: 75, code: 'SAVE75' });
    const result = await resolveAppliedOffer({
      restaurantId: rid,
      offerCode: '  SAVE75  ',
      items: [],
      subtotal: 500,
    });
    assert.equal(result.discountAmount, 75);
    assert.equal(result.appliedOffer.code, 'SAVE75');
  });

  it('unknown offerId → throws 400 Invalid or expired offer code', async () => {
    const rid = fakeRestaurantId();
    await assert.rejects(
      () =>
        resolveAppliedOffer({
          restaurantId: rid,
          offerId: new mongoose.Types.ObjectId(),
          items: [],
          subtotal: 500,
        }),
      (err) => {
        assert.equal(err.status, 400);
        assert.ok(err.message.includes('Invalid or expired'));
        return true;
      }
    );
  });
});
