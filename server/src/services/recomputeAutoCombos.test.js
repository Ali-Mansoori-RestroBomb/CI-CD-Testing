import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Offer, recomputeAutoCombos, clearComboOfferCache;
const rid = new mongoose.Types.ObjectId();
const A = new mongoose.Types.ObjectId(); const B = new mongoose.Types.ObjectId();

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Offer } = await import('../models/Offer.js'));
  ({ recomputeAutoCombos } = await import('./offer.service.js'));
  ({ clearComboOfferCache } = await import('./comboCache.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  clearComboOfferCache();
  const now = Date.now();
  await Offer.create({
    restaurantId: rid, label: 'A+B @ ₹149', type: 'combo', comboPrice: 149,
    comboItems: [{ itemId: A, name: 'A', qty: 1 }, { itemId: B, name: 'B', qty: 1 }],
    isActive: true, startAt: new Date(now - 1000), endAt: new Date(now + 3600_000),
  });
});

describe('recomputeAutoCombos', () => {
  it('drops the combo when a component is voided', async () => {
    const order = {
      restaurantId: rid,
      items: [
        { menuItemId: A, price: 100, quantity: 1, billAdjustment: { voided: false } },
        { menuItemId: B, price: 100, quantity: 1, billAdjustment: { voided: true } },
      ],
      appliedCombos: [{ offerId: new mongoose.Types.ObjectId(), label: 'A+B @ ₹149', comboPrice: 149, sets: 1, discountAmount: 51 }],
      markModified() {},
    };
    await recomputeAutoCombos(order);
    assert.deepEqual(order.appliedCombos, []);
  });

  it('keeps the combo when both components remain', async () => {
    const order = {
      restaurantId: rid,
      items: [
        { menuItemId: A, price: 100, quantity: 1, billAdjustment: { voided: false } },
        { menuItemId: B, price: 100, quantity: 1, billAdjustment: { voided: false } },
      ],
      appliedCombos: [],
      markModified() {},
    };
    await recomputeAutoCombos(order);
    assert.equal(order.appliedCombos.length, 1);
    assert.equal(order.appliedCombos[0].discountAmount, 51);
  });
});
