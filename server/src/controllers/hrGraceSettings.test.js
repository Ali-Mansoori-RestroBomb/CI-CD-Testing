// settings.hrSelfMarking.graceMinutes rides PATCH /restaurants/me like the fence
// radius, so the owner-only rule is enforced per field in patchMe. It decides
// when a mark counts as late, so a manager must not be able to widen it.
// Values are read back out of Mongo, not from the response.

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

describe('settings.hrSelfMarking.graceMinutes', () => {
  test('the owner can change it, and it round-trips to Mongo', async () => {
    const r = await seed({ enabled: true, fenceMeters: 40, graceMinutes: 10 });
    const { res, doc } = await patch(r._id.toString(), 'owner', {
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 40, graceMinutes: 15 } },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(doc.settings.hrSelfMarking.graceMinutes, 15);
    assert.equal(doc.settings.hrSelfMarking.fenceMeters, 40);
  });

  test('a manager cannot change it — 403, and nothing is written', async () => {
    const r = await seed({ enabled: true, fenceMeters: 40, graceMinutes: 10 });
    const { res, doc } = await patch(r._id.toString(), 'manager', {
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 40, graceMinutes: 45 } },
    });
    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /owner/i);
    assert.equal(doc.settings.hrSelfMarking.graceMinutes, 10);
  });

  test('a manager flipping the switch while resending the same grace is fine, including the unset default', async () => {
    const r = await seed({ enabled: false, fenceMeters: 40 }); // graceMinutes unset -> schema default 10
    const { res, doc } = await patch(r._id.toString(), 'manager', {
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 40, graceMinutes: 10 } },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(doc.settings.hrSelfMarking.enabled, true);
  });

  test('61 is refused with 400; 60 and 0 are accepted', async () => {
    const r = await seed({ enabled: true, fenceMeters: 40, graceMinutes: 10 });
    const bad = await patch(r._id.toString(), 'owner', { settings: { hrSelfMarking: { graceMinutes: 61 } } });
    assert.equal(bad.res.statusCode, 400);
    assert.equal(bad.doc.settings.hrSelfMarking.graceMinutes, 10);
    const sixty = await patch(r._id.toString(), 'owner', { settings: { hrSelfMarking: { graceMinutes: 60 } } });
    assert.equal(sixty.res.statusCode, 200);
    assert.equal(sixty.doc.settings.hrSelfMarking.graceMinutes, 60);
    const zero = await patch(r._id.toString(), 'owner', { settings: { hrSelfMarking: { graceMinutes: 0 } } });
    assert.equal(zero.res.statusCode, 200);
    assert.equal(zero.doc.settings.hrSelfMarking.graceMinutes, 0);
  });

  test('negative, fractional and junk are refused, not coerced', async () => {
    const r = await seed({ enabled: true, fenceMeters: 40, graceMinutes: 10 });
    for (const bad of [-1, 2.5, 'late', null]) {
      const { res } = await patch(r._id.toString(), 'owner', { settings: { hrSelfMarking: { graceMinutes: bad } } });
      assert.equal(res.statusCode, 400, `graceMinutes: ${JSON.stringify(bad)} must be refused`);
    }
    const doc = await Restaurant.findById(r._id).lean();
    assert.equal(doc.settings.hrSelfMarking.graceMinutes, 10);
  });

  test('booleans, arrays, objects and blank strings are refused, not coerced by Number()', async () => {
    const r = await seed({ enabled: true, fenceMeters: 40, graceMinutes: 10 });
    for (const bad of [true, false, [10], ['10'], {}, ' ']) {
      const { res } = await patch(r._id.toString(), 'owner', { settings: { hrSelfMarking: { graceMinutes: bad } } });
      assert.equal(res.statusCode, 400, `graceMinutes: ${JSON.stringify(bad)} must be refused`);
    }
    const ok = await patch(r._id.toString(), 'owner', { settings: { hrSelfMarking: { graceMinutes: '15' } } });
    assert.equal(ok.res.statusCode, 200);
    assert.equal((await Restaurant.findById(r._id).lean()).settings.hrSelfMarking.graceMinutes, 15);
  });

  test('a save carrying only the fence keeps the stored grace', async () => {
    const r = await seed({ enabled: true, fenceMeters: 40, graceMinutes: 25 });
    const { doc } = await patch(r._id.toString(), 'owner', { settings: { hrSelfMarking: { fenceMeters: 50 } } });
    assert.equal(doc.settings.hrSelfMarking.graceMinutes, 25);
  });
});
