import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Offer, getActiveComboOffers, clearComboOfferCache, resolveOrderCombos;
const rid = new mongoose.Types.ObjectId();
const A = new mongoose.Types.ObjectId(); const B = new mongoose.Types.ObjectId();

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Offer } = await import('../models/Offer.js'));
  ({ getActiveComboOffers, clearComboOfferCache } = await import('./comboCache.service.js'));
  ({ resolveOrderCombos } = await import('./offer.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  clearComboOfferCache();
});

async function seedCombo() {
  const now = Date.now();
  await Offer.create({
    restaurantId: rid, label: 'A+B Combo @ ₹149', type: 'combo', comboPrice: 149,
    comboItems: [{ itemId: A, name: 'A', qty: 1 }, { itemId: B, name: 'B', qty: 1 }],
    isActive: true, startAt: new Date(now - 1000), endAt: new Date(now + 3600_000),
  });
}

describe('comboCache + resolveOrderCombos', () => {
  it('returns only live combo offers', async () => {
    await seedCombo();
    const offers = await getActiveComboOffers(rid);
    assert.equal(offers.length, 1);
    assert.equal(offers[0].comboPrice, 149);
  });

  it('resolveOrderCombos allocates against live combos', async () => {
    await seedCombo();
    clearComboOfferCache();
    const items = [
      { menuItemId: A, price: 100, quantity: 1 },
      { menuItemId: B, price: 100, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = await resolveOrderCombos(rid, items);
    assert.equal(appliedCombos.length, 1);
    assert.equal(totalDiscount, 51); // 200 - 149
  });
});
