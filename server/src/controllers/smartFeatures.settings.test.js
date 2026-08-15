// Persistence for the two new owner-facing settings.
//
// Both of these are the failure mode this codebase has already been bitten by
// twice: a field the UI posts that the Mongoose schema never declared, or that the
// settings whitelist never named, is dropped in silence. The save returns 200, the
// screen echoes the value back, and nothing changed. (`flags.posVoiceWakeWord` and
// the Kitchen screen's own `railModeEnabled` were both exactly this.) So these
// tests read the value back OUT OF MONGO rather than trusting the response.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';
import { getPlanFeatures } from '../config/plans.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

async function seed(settings) {
  return Restaurant.create({
    name: 'Cafe', segment: 'cafe',
    owner: { name: 'Owner', email: `o${Date.now()}@test.com`, phone: '9999999999', passwordHash: 'hash' },
    plan: { tier: 'growth', isActive: true },
    ...(settings ? { settings } : {}),
  });
}

async function patch(id, body) {
  const req = { user: { restaurantId: id, id }, body };
  const res = { status() { return this; }, json() { return this; } };
  await patchMe(req, res, (e) => { if (e) throw e; });
  return Restaurant.findById(id).lean();
}

describe('settings.smartFeatures round-trips to Mongo', () => {
  test('an opt-out is actually persisted, not silently dropped', async () => {
    const r = await seed();
    const after = await patch(r._id.toString(), { settings: { smartFeatures: { digest: false } } });
    assert.equal(after.settings.smartFeatures.digest, false);
  });

  test('and it really disables the feature once stored', async () => {
    const r = await seed();
    assert.equal(getPlanFeatures(await Restaurant.findById(r._id).lean()).digest, true);
    const after = await patch(r._id.toString(), { settings: { smartFeatures: { digest: false } } });
    assert.equal(getPlanFeatures(after).digest, false);
  });

  test('switching one off does not wipe the others', async () => {
    const r = await seed({ smartFeatures: { digest: false } });
    const after = await patch(r._id.toString(), { settings: { smartFeatures: { mood: false } } });
    assert.equal(after.settings.smartFeatures.digest, false, 'the earlier opt-out was clobbered');
    assert.equal(after.settings.smartFeatures.mood, false);
  });

  test('switching one back on removes the opt-out', async () => {
    const r = await seed({ smartFeatures: { digest: false } });
    const after = await patch(r._id.toString(), { settings: { smartFeatures: { digest: true } } });
    assert.equal(getPlanFeatures(after).digest, true);
  });

  test('an unknown key is not stored', async () => {
    const r = await seed();
    const after = await patch(r._id.toString(), { settings: { smartFeatures: { notARealFeature: false } } });
    assert.equal(after.settings?.smartFeatures?.notARealFeature, undefined);
  });

  test('a commercial limit cannot be set through this door', async () => {
    const r = await seed();
    const after = await patch(r._id.toString(), { settings: { smartFeatures: { tableLimit: 9999 } } });
    assert.equal(after.settings?.smartFeatures?.tableLimit, undefined);
  });

  test('junk instead of a map is ignored', async () => {
    const r = await seed({ smartFeatures: { digest: false } });
    const after = await patch(r._id.toString(), { settings: { smartFeatures: 'nope' } });
    assert.equal(after.settings.smartFeatures.digest, false, 'existing opt-outs survived');
  });
});

describe('settings.kitchen.batchItems round-trips to Mongo', () => {
  test('defaults to true — grouping is what every kitchen does today', async () => {
    const r = await seed();
    const fresh = await Restaurant.findById(r._id).lean();
    assert.notEqual(fresh.settings?.kitchen?.batchItems, false);
  });

  test('the owner can turn grouping off', async () => {
    const r = await seed();
    const after = await patch(r._id.toString(), { settings: { kitchen: { batchItems: false } } });
    assert.equal(after.settings.kitchen.batchItems, false);
  });

  test('and back on', async () => {
    const r = await seed({ kitchen: { batchItems: false } });
    const after = await patch(r._id.toString(), { settings: { kitchen: { batchItems: true } } });
    assert.equal(after.settings.kitchen.batchItems, true);
  });

  test('setting it does not clobber the other kitchen keys', async () => {
    // The exact bug the whitelist comment in restaurant.controller.js warns about.
    const r = await seed({ kitchen: { mode: 'kot_only', railModeEnabled: true, stations: [{ name: 'Bar', courseOrders: [5], chefCount: 1 }] } });
    const after = await patch(r._id.toString(), { settings: { kitchen: { batchItems: false } } });
    assert.equal(after.settings.kitchen.mode, 'kot_only');
    assert.equal(after.settings.kitchen.railModeEnabled, true);
    assert.equal(after.settings.kitchen.stations.length, 1);
    assert.equal(after.settings.kitchen.batchItems, false);
  });

  test('junk is dropped rather than stored', async () => {
    const r = await seed({ kitchen: { batchItems: false } });
    const after = await patch(r._id.toString(), { settings: { kitchen: { batchItems: 'yes please' } } });
    assert.equal(after.settings.kitchen.batchItems, false, 'unchanged — junk dropped');
  });
});
