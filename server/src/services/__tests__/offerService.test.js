import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createOfferForRestaurant } from '../offer.service.js';
import Offer from '../../models/Offer.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('creates a percentage offer', async () => {
  const rid = new mongoose.Types.ObjectId();
  const offer = await createOfferForRestaurant(rid, { label: '10% off', type: 'percentage', value: 10, startAt: new Date().toISOString(), endAt: new Date(Date.now()+86400e3).toISOString() });
  assert.equal(offer.type, 'percentage');
  assert.equal(offer.value, 10);
  assert.equal(String(offer.restaurantId), String(rid));
  assert.equal(await Offer.countDocuments({ restaurantId: rid }), 1);
});

test('rejects invalid percentage value', async () => {
  const rid = new mongoose.Types.ObjectId();
  await assert.rejects(() => createOfferForRestaurant(rid, { label: 'x', type: 'percentage', value: 150, startAt: new Date().toISOString(), endAt: new Date(Date.now()+1e6).toISOString() }), (e) => e.status === 400);
});
