// BUG-002: "Upsell setting not applying after update." Root cause — same
// failure mode this codebase has already been bitten by twice before
// (see smartFeatures.settings.test.js's opening comment: smartFeatures,
// kitchen): settings.upsell had no field-level merge in patchMe, so saving
// from the Waiter Upsell "priority items" screen (UpsellConfig.jsx), which
// posts ONLY `{ priorityItemIds }`, silently reset enabled/aggressiveness/
// maxSuggestionsPerOrder/excludedItemIds/customPairings back to nothing —
// the generic shallow `updates.settings = {...current, ...incoming}` replaced
// the whole upsell object with whatever partial one arrived.
//
// These tests read the value back OUT OF MONGO rather than trusting the
// response, same discipline as the smartFeatures/kitchen tests.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

async function seed(settings) {
  return Restaurant.create({
    name: 'Cafe', segment: 'cafe',
    owner: { name: 'Owner', email: `o${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`, phone: '9999999999', passwordHash: 'hash' },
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

describe('settings.upsell round-trips to Mongo without clobbering sibling fields', () => {
  test('enabled/aggressiveness/maxSuggestionsPerOrder persist', async () => {
    const r = await seed();
    const after = await patch(r._id.toString(), {
      settings: { upsell: { enabled: true, aggressiveness: 'active', maxSuggestionsPerOrder: 3 } },
    });
    assert.equal(after.settings.upsell.enabled, true);
    assert.equal(after.settings.upsell.aggressiveness, 'active');
    assert.equal(after.settings.upsell.maxSuggestionsPerOrder, 3);
  });

  test('BUG-002: saving priorityItemIds alone (the Waiter Upsell screen\'s exact payload) does not wipe enabled/aggressiveness/maxSuggestionsPerOrder/excludedItemIds/customPairings', async () => {
    const itemA = new mongoose.Types.ObjectId();
    const itemB = new mongoose.Types.ObjectId();
    const excluded = new mongoose.Types.ObjectId();
    const r = await seed({
      upsell: {
        enabled: true,
        aggressiveness: 'active',
        maxSuggestionsPerOrder: 4,
        excludedItemIds: [excluded],
        customPairings: [{ triggerItemId: itemA, suggestItemId: itemB }],
      },
    });

    // Exact shape UpsellConfig.jsx's handleSave sends (pre-fix): only priorityItemIds.
    const after = await patch(r._id.toString(), {
      settings: { upsell: { priorityItemIds: [itemA] } },
    });

    assert.equal(after.settings.upsell.priorityItemIds.map(String)[0], String(itemA), 'the field actually being saved must persist');
    assert.equal(after.settings.upsell.enabled, true, 'enabled must survive — this is the exact bug');
    assert.equal(after.settings.upsell.aggressiveness, 'active', 'aggressiveness must survive');
    assert.equal(after.settings.upsell.maxSuggestionsPerOrder, 4, 'maxSuggestionsPerOrder must survive');
    assert.equal(after.settings.upsell.excludedItemIds.map(String)[0], String(excluded), 'excludedItemIds must survive');
    assert.equal(after.settings.upsell.customPairings.length, 1, 'customPairings must survive');
  });

  test('saving enabled/aggressiveness (the main Upsell Settings screen) does not wipe priorityItemIds', async () => {
    const priority = new mongoose.Types.ObjectId();
    const r = await seed({ upsell: { priorityItemIds: [priority] } });
    const after = await patch(r._id.toString(), {
      settings: { upsell: { enabled: false, aggressiveness: 'subtle' } },
    });
    assert.equal(after.settings.upsell.priorityItemIds.map(String)[0], String(priority));
    assert.equal(after.settings.upsell.enabled, false);
    assert.equal(after.settings.upsell.aggressiveness, 'subtle');
  });

  test('an invalid aggressiveness value is dropped, not stored', async () => {
    const r = await seed({ upsell: { aggressiveness: 'moderate' } });
    const after = await patch(r._id.toString(), { settings: { upsell: { aggressiveness: 'nuclear' } } });
    assert.equal(after.settings.upsell.aggressiveness, 'moderate', 'unchanged — junk enum value dropped');
  });

  test('maxSuggestionsPerOrder is clamped to 1-5', async () => {
    const r = await seed();
    const tooHigh = await patch(r._id.toString(), { settings: { upsell: { maxSuggestionsPerOrder: 99 } } });
    assert.equal(tooHigh.settings.upsell.maxSuggestionsPerOrder, 5);
    const tooLow = await patch(r._id.toString(), { settings: { upsell: { maxSuggestionsPerOrder: 0 } } });
    assert.equal(tooLow.settings.upsell.maxSuggestionsPerOrder, 1);
  });

  test('a non-ObjectId entry in excludedItemIds/priorityItemIds is filtered out, valid ones kept', async () => {
    const valid = new mongoose.Types.ObjectId();
    const r = await seed();
    const after = await patch(r._id.toString(), {
      settings: { upsell: { excludedItemIds: [String(valid), 'not-an-id', ''] } },
    });
    assert.equal(after.settings.upsell.excludedItemIds.length, 1);
    assert.equal(String(after.settings.upsell.excludedItemIds[0]), String(valid));
  });

  test('a customPairings entry missing a valid triggerItemId/suggestItemId is dropped', async () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    const r = await seed();
    const after = await patch(r._id.toString(), {
      settings: {
        upsell: {
          customPairings: [
            { triggerItemId: a, suggestItemId: b },
            { triggerItemId: a, suggestItemId: '' },
            { triggerItemId: '', suggestItemId: b },
          ],
        },
      },
    });
    assert.equal(after.settings.upsell.customPairings.length, 1);
  });

  test('junk instead of an object is ignored — existing upsell settings survive', async () => {
    const r = await seed({ upsell: { enabled: true } });
    const after = await patch(r._id.toString(), { settings: { upsell: 'nope' } });
    assert.equal(after.settings.upsell.enabled, true, 'existing settings survived junk input');
  });

  test('per-place switches save; a partial save keeps the places it did not mention', async () => {
    const r = await seed({ upsell: { enabled: true } });
    let after = await patch(r._id.toString(), { settings: { upsell: { surfaces: { flashPos: false, kiosk: 'yes' } } } });
    assert.equal(after.settings.upsell.surfaces.flashPos, false);
    assert.equal(after.settings.upsell.surfaces.kiosk, true, 'junk value ignored, stays on');
    assert.equal(after.settings.upsell.surfaces.pwa, true);
    after = await patch(r._id.toString(), { settings: { upsell: { surfaces: { pwa: false } } } });
    assert.equal(after.settings.upsell.surfaces.flashPos, false, 'earlier switch kept');
    assert.equal(after.settings.upsell.surfaces.pwa, false);
    assert.equal(after.settings.upsell.enabled, true);
  });
});
