import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import MenuItem from '../../../../models/MenuItem.js';
import { suggestForGuest, topicFor } from '../guestAnswer.js';

const rid = new mongoose.Types.ObjectId();
const other = new mongoose.Types.ObjectId();
const item = (name, extra = {}) => ({ restaurantId: rid, name, category: 'Mains', price: 100, ...extra });

describe('F6 — what to suggest', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });
  beforeEach(async () => {
    await MenuItem.deleteMany({});
    await MenuItem.insertMany([
      item('Chicken 65', { category: 'Starters', spiceLevel: 'hot', isVeg: false }),
      item('Mirchi Paneer', { category: 'Starters', spiceLevel: 'medium' }),
      item('Hara Bhara Kabab', { category: 'Starters', spiceLevel: 'mild', isChefSpecial: true }),
      item('Dal Makhani', { spiceLevel: 'mild', isTodaysSpecial: true }),
      item('Laal Maas', { spiceLevel: 'hot', isVeg: false, isAvailable: false }),
      item('Gulab Jamun', { category: 'Desserts' }),
      item('Jain Paneer', { isJain: true }),
      { restaurantId: other, name: 'Other Store Vindaloo', category: 'Mains', price: 1, spiceLevel: 'hot' },
    ]);
  });

  it('spicy: available medium/hot dishes in this restaurant, top 2', async () => {
    assert.deepEqual(await suggestForGuest(rid, ['spicy']), { topic: 'Spicy', names: ['Chicken 65', 'Mirchi Paneer'] });
  });

  it('specials rank first', async () => {
    const s = await suggestForGuest(rid, ['starter']);
    assert.deepEqual(s, { topic: 'Starter', names: ['Hara Bhara Kabab', 'Chicken 65'] });
  });

  it('kinds combine: special starters', async () => {
    assert.deepEqual(await suggestForGuest(rid, ['starter', 'special']), { topic: 'Starter', names: ['Hara Bhara Kabab'] });
  });

  it('no special in that kind → falls back to the kind alone, once', async () => {
    await MenuItem.updateMany({}, { $set: { isChefSpecial: false, isTodaysSpecial: false } });
    assert.deepEqual(await suggestForGuest(rid, ['starter', 'special']), { topic: 'Starter', names: ['Chicken 65', 'Hara Bhara Kabab'] });
  });

  it('special alone', async () => {
    assert.deepEqual(await suggestForGuest(rid, ['special']), { topic: 'Special', names: ['Dal Makhani', 'Hara Bhara Kabab'] });
  });

  it('dessert, jain, veg', async () => {
    assert.deepEqual(await suggestForGuest(rid, ['dessert']), { topic: 'Meethe', names: ['Gulab Jamun'] });
    assert.deepEqual(await suggestForGuest(rid, ['jain']), { topic: 'Jain', names: ['Jain Paneer'] });
    assert.deepEqual(await suggestForGuest(rid, ['spicy', 'veg']), { topic: 'Spicy', names: ['Mirchi Paneer'] });
  });

  it('nothing matches → null (silence beats "nahi hai")', async () => {
    assert.equal(await suggestForGuest(rid, ['jain', 'spicy']), null);
    assert.equal(await suggestForGuest(rid, []), null);
    assert.equal(await suggestForGuest(rid, ['unknown']), null);
  });

  it('topic order: spicy, starter, dessert, jain, veg, special', () => {
    assert.equal(topicFor(['special', 'starter']), 'Starter');
    assert.equal(topicFor(['veg', 'spicy']), 'Spicy');
    assert.equal(topicFor(['special', 'veg']), 'Veg');
    assert.equal(topicFor(['dessert', 'jain']), 'Meethe');
    assert.equal(topicFor([]), null);
  });
});
