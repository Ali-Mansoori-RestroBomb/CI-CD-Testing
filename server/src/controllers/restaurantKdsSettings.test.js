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

describe('settings.kitchen.kds.ticketColors', () => {
  test('a store that never set it has none at all', async () => {
    const r = await seed({});
    const doc = await Restaurant.findById(r._id).lean();
    assert.equal(doc.settings.kitchen.kds.ticketColors, undefined);
  });

  test('saves one colour at a time, merged, without touching the other kds options', async () => {
    const r = await seed({ kds: { batchSameItems: true } });
    const id = r._id.toString();
    await patch(id, 'owner', { settings: { kitchen: { kds: { ticketColors: { enabled: true } } } } });
    await patch(id, 'owner', { settings: { kitchen: { kds: { ticketColors: { dineIn: 'green' } } } } });
    const { doc } = await patch(id, 'owner', { settings: { kitchen: { kds: { ticketColors: { takeaway: 'red' } } } } });
    assert.deepEqual(doc.settings.kitchen.kds.ticketColors, { enabled: true, dineIn: 'green', takeaway: 'red' });
    assert.equal(doc.settings.kitchen.kds.batchSameItems, true);
  });

  test('a colour not on the palette is refused and nothing is written', async () => {
    const r = await seed({ kds: { ticketColors: { enabled: true, dineIn: 'blue' } } });
    const { res, doc } = await patch(r._id.toString(), 'owner', { settings: { kitchen: { kds: { ticketColors: { dineIn: 'url(evil)' } } } } });
    assert.equal(res.statusCode, 400);
    assert.equal(doc.settings.kitchen.kds.ticketColors.dineIn, 'blue');
  });

  test('an unknown bucket is ignored', async () => {
    const r = await seed({});
    const { doc } = await patch(r._id.toString(), 'owner', { settings: { kitchen: { kds: { ticketColors: { enabled: true, vip: 'red' } } } } });
    assert.deepEqual(doc.settings.kitchen.kds.ticketColors, { enabled: true });
  });
});

describe('settings.kitchen.kds.unpaidRing', () => {
  test('absent until set, then saves and turns off without touching ticket colours', async () => {
    const r = await seed({ kds: { ticketColors: { enabled: true } } });
    assert.equal((await Restaurant.findById(r._id).lean()).settings.kitchen.kds.unpaidRing, undefined);
    const on = await patch(r._id.toString(), 'owner', { settings: { kitchen: { kds: { unpaidRing: true } } } });
    assert.equal(on.doc.settings.kitchen.kds.unpaidRing, true);
    assert.equal(on.doc.settings.kitchen.kds.ticketColors.enabled, true);
    const off = await patch(r._id.toString(), 'owner', { settings: { kitchen: { kds: { unpaidRing: false } } } });
    assert.equal(off.doc.settings.kitchen.kds.unpaidRing, false);
  });

  test('a non-boolean is ignored', async () => {
    const r = await seed({});
    const { doc } = await patch(r._id.toString(), 'owner', { settings: { kitchen: { kds: { unpaidRing: 'yes' } } } });
    assert.equal(doc.settings.kitchen.kds.unpaidRing, undefined);
  });
});

