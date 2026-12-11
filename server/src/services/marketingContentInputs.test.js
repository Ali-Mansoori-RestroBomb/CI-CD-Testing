import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, MenuItem, MarketingReview, Offer, gatherContentInputs;
const at = (day) => new Date(`2026-07-${String(day).padStart(2, '0')}T06:00:00.000Z`);

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: MenuItem } = await import('../models/MenuItem.js'));
  ({ default: MarketingReview } = await import('../models/MarketingReview.js'));
  ({ default: Offer } = await import('../models/Offer.js'));
  ({ gatherContentInputs } = await import('./marketingContentInputs.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

describe('gatherContentInputs', () => {
  it('aggregates menu, loved dishes, top aspect, active offers, festivals, momentum', async () => {
    const rid = new mongoose.Types.ObjectId();
    const restaurant = { _id: rid, name: 'Cafe', city: 'Mumbai', settings: {} };

    await MenuItem.create({ restaurantId: rid, name: 'Cold Coffee', category: 'Beverages', price: 120 });
    await MenuItem.create({ restaurantId: rid, name: 'Masala Maggi', category: 'Snacks', price: 80 });

    // reviews: Cold Coffee loved (recent), Masala Maggi once (old)
    await MarketingReview.create({ restaurantId: rid, aspects: ['food'], dishes: [{ name: 'Cold Coffee' }], ymdIST: '2026-07-10', createdAt: at(10) });
    await MarketingReview.create({ restaurantId: rid, aspects: ['food'], dishes: [{ name: 'Cold Coffee' }], ymdIST: '2026-07-11', createdAt: at(11) });
    await MarketingReview.create({ restaurantId: rid, aspects: ['food'], dishes: [{ name: 'Cold Coffee' }], ymdIST: '2026-07-12', createdAt: at(12) });
    await MarketingReview.create({ restaurantId: rid, aspects: ['ambience'], dishes: [], ymdIST: '2026-07-09', createdAt: at(9) });

    await Offer.create({ restaurantId: rid, label: 'Monsoon 20', type: 'percentage', value: 20, code: 'RAIN20', isActive: true, startAt: at(1), endAt: at(28) });

    const now = at(28); // recent window = last 30d includes the July reviews
    const out = await gatherContentInputs(restaurant, { month: '2026-07', now });

    assert.deepEqual(out.menu.categories.sort(), ['Beverages', 'Snacks']);
    assert.equal(out.lovedDishes[0].name, 'Cold Coffee');
    assert.equal(out.lovedDishes[0].mentions, 3);
    assert.equal(out.topAspect, 'food'); // 3 food vs 1 ambience
    assert.equal(out.offers[0].label, 'Monsoon 20');
    assert.equal(out.offers[0].valueText, '20% off');
    assert.equal(out.offers[0].code, 'RAIN20');
    assert.ok(out.momentum.some((m) => m.name === 'Cold Coffee')); // 3 recent, 0 prior
    assert.equal(out.season, 'monsoon');
  });

  it('excludes offers outside the plan month and returns empty signals gracefully', async () => {
    const rid = new mongoose.Types.ObjectId();
    const restaurant = { _id: rid, name: 'Empty', city: '', settings: {} };
    await Offer.create({ restaurantId: rid, label: 'Old', type: 'fixed', value: 50, isActive: true, startAt: new Date('2026-05-01'), endAt: new Date('2026-05-31') });
    const out = await gatherContentInputs(restaurant, { month: '2026-07', now: at(15) });
    assert.equal(out.offers.length, 0);
    assert.deepEqual(out.lovedDishes, []);
    assert.equal(out.topAspect, null);
    assert.deepEqual(out.momentum, []);
  });
});
