import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Ingredient from './Ingredient.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Ingredient.deleteMany({}); });

test('Vegetable is an accepted ingredient category', async () => {
  const rid = new mongoose.Types.ObjectId();
  const ing = await Ingredient.create({ restaurantId: rid, name: 'Tomato', unit: 'kg', category: 'Vegetable' });
  assert.equal(ing.category, 'Vegetable');
});

test('an off-list category is rejected', async () => {
  const rid = new mongoose.Types.ObjectId();
  await assert.rejects(() => Ingredient.create({ restaurantId: rid, name: 'X', unit: 'kg', category: 'NotARealCategory' }));
});
