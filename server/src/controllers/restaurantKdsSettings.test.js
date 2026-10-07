// Unified KDS board settings — settings.kitchen.kds — ride PATCH /restaurants/me,
// which is owner-or-manager (restaurant.routes.js). Modelled on
// hrFenceSettings.test.js: call patchMe directly with a fake req/res, and read
// the saved value back OUT OF MONGO, not from the response — a field the
// whitelist drops is still a 200.
//
// Spec: docs/superpowers/specs/2026-10-07-unified-kds-design.md §2.3.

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

const seed = (kitchen) => Restaurant.create({
  name: 'Cafe', segment: 'cafe',
  owner: { name: 'Owner', email: `o${Date.now()}${Math.random()}@test.com`, phone: '9999999999', passwordHash: 'hash' },
  plan: { tier: 'growth', isActive: true },
  settings: { kitchen },
});

async function patch(id, role, body) {
  const req = { user: { restaurantId: id, id, role }, body };
  const res = {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  await patchMe(req, res, (e) => { if (e) throw e; });
  return { res, doc: await Restaurant.findById(id).lean() };
}

describe('settings.kitchen.kds', () => {
  test('owner saves kitchen.kds and it round-trips merged', async () => {
    const r = await seed({ railModeEnabled: true });
    const { res, doc } = await patch(r._id.toString(), 'owner', {
      settings: { kitchen: { kds: { batchSameItems: true } } },
    });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(doc.settings.kitchen.kds, {
      readyClearMinutes: 3,
      batchSameItems: true,
      stationSplit: true,
      serveStep: false,
    });
    assert.equal(doc.settings.kitchen.railModeEnabled, true, 'unrelated kitchen field must survive the save');
  });

  test('readyClearMinutes outside 1-60 is refused with 400 and nothing changes', async () => {
    const r = await seed({});
    for (const bad of [0, 61]) {
      const { res, doc } = await patch(r._id.toString(), 'owner', {
        settings: { kitchen: { kds: { readyClearMinutes: bad } } },
      });
      assert.equal(res.statusCode, 400, `readyClearMinutes: ${bad} must be refused`);
      assert.equal(doc.settings.kitchen.kds.readyClearMinutes, 3, 'the stored default must be untouched');
    }
  });

  test('a kds save does not clobber stations or railModeEnabled', async () => {
    const r = await seed({
      railModeEnabled: true,
      stations: [{ name: 'Grill', courseOrders: [1, 2], chefCount: 3 }],
    });
    const { res, doc } = await patch(r._id.toString(), 'manager', {
      settings: { kitchen: { kds: { stationSplit: false } } },
    });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(doc.settings.kitchen.railModeEnabled, true);
    assert.equal(doc.settings.kitchen.stations.length, 1);
    assert.equal(doc.settings.kitchen.stations[0].name, 'Grill');
    assert.equal(doc.settings.kitchen.kds.stationSplit, false);
  });
});
