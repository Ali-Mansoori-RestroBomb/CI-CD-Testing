// The geofence radius rides PATCH /restaurants/me, which is owner-or-manager
// and sits outside the HR module's gate chain entirely. The fence is the only
// thing standing between a mark and somebody marking from home, so widening
// it is owner-only — enforced per field in the controller, because the route
// carries every other setting a manager legitimately edits.
//
// Values are read back OUT OF MONGO, not from the response: a field the
// settings whitelist never names is dropped in silence and the save still
// returns 200 (see smartFeatures.settings.test.js's header).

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

const seed = (hrSelfMarking) => Restaurant.create({
  name: 'Cafe', segment: 'cafe',
  owner: { name: 'Owner', email: `o${Date.now()}${Math.random()}@test.com`, phone: '9999999999', passwordHash: 'hash' },
  plan: { tier: 'growth', isActive: true },
  settings: { hrSelfMarking },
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

describe('settings.hrSelfMarking.fenceMeters', () => {
  test('the owner can change it, and it round-trips to Mongo', async () => {
    const r = await seed({ enabled: true, fenceMeters: 10 });
    const { res, doc } = await patch(r._id.toString(), 'owner', {
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 40 } },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(doc.settings.hrSelfMarking.fenceMeters, 40);
  });

  // THE POINT OF THIS FILE. A UI-only gate is theatre: the request is one
  // curl away.
  test('a manager cannot widen it — 403, and nothing is written', async () => {
    const r = await seed({ enabled: true, fenceMeters: 10 });
    const { res, doc } = await patch(r._id.toString(), 'manager', {
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 150 } },
    });
    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /owner/i);
    assert.equal(doc.settings.hrSelfMarking.fenceMeters, 10, 'the stored radius must be untouched');
  });

  // The settings section sends BOTH fields together (patchMe merges
  // `settings` shallowly), so a manager flipping the switch resends the
  // stored radius. Refusing that would take the A-vs-B switch away from
  // managers as collateral damage — which is why the gate is on a CHANGE,
  // not on the field's presence.
  test('a manager may still flip the enabled switch while resending the same radius', async () => {
    const r = await seed({ enabled: false, fenceMeters: 25 });
    const { res, doc } = await patch(r._id.toString(), 'manager', {
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 25 } },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(doc.settings.hrSelfMarking.enabled, true);
    assert.equal(doc.settings.hrSelfMarking.fenceMeters, 25);
  });

  test('the cap is enforced — a fence that accepts the next town over is refused', async () => {
    const r = await seed({ enabled: true, fenceMeters: 10 });
    // 201 is one metre past the cap: a test at 50,000 would also pass against
    // a cap of 1,000, and prove nothing about where the boundary is.
    const { res, doc } = await patch(r._id.toString(), 'owner', {
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 201 } },
    });
    assert.equal(res.statusCode, 400);
    assert.equal(doc.settings.hrSelfMarking.fenceMeters, 10);
  });

  test('exactly the cap is allowed — the boundary is inclusive', async () => {
    const r = await seed({ enabled: true, fenceMeters: 10 });
    const { res, doc } = await patch(r._id.toString(), 'owner', {
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 200 } },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(doc.settings.hrSelfMarking.fenceMeters, 200);
  });

  test('zero and junk are refused, not coerced to something', async () => {
    const r = await seed({ enabled: true, fenceMeters: 10 });
    for (const bad of [0, -5, 'wide']) {
      const { res } = await patch(r._id.toString(), 'owner', {
        settings: { hrSelfMarking: { enabled: true, fenceMeters: bad } },
      });
      assert.equal(res.statusCode, 400, `fenceMeters: ${JSON.stringify(bad)} must be refused`);
    }
    const doc = await Restaurant.findById(r._id).lean();
    assert.equal(doc.settings.hrSelfMarking.fenceMeters, 10);
  });

  test('a save carrying only `enabled` keeps the stored radius', async () => {
    const r = await seed({ enabled: false, fenceMeters: 35 });
    const { doc } = await patch(r._id.toString(), 'owner', {
      settings: { hrSelfMarking: { enabled: true } },
    });
    assert.equal(doc.settings.hrSelfMarking.enabled, true);
    assert.equal(doc.settings.hrSelfMarking.fenceMeters, 35, 'the other field must not be dropped');
  });
});
