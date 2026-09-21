// server/src/controllers/payrollSettingsGuard.test.js
//
// `PATCH /restaurants/me` is owner-OR-MANAGER and its settings block has no
// whitelist: `updates.settings = { ...current.settings, ...incoming }`, so any
// key a caller invents is written. Payroll rules decide what everybody is paid
// and have their own owner-only endpoint; reaching them through this route
// would make that gate decorative.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';

let mongo, rid;
before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'Cafe', segment: 'cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    settings: { payroll: { latesPerDayCut: 3 } },
  });
  rid = r._id.toString();
});

async function patch(role, body) {
  const req = { user: { restaurantId: rid, id: rid, role }, body };
  const res = {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  await patchMe(req, res, (e) => { if (e) throw e; });
  return { res, doc: await Restaurant.findById(rid).lean() };
}

describe('settings.payroll cannot be reached through PATCH /restaurants/me', () => {
  test('a manager cannot rewrite the deduction rules', async () => {
    const { res, doc } = await patch('manager', { settings: { payroll: { latesPerDayCut: 99 } } });
    assert.equal(res.statusCode, 200, 'the save itself succeeds; the payroll key is dropped');
    assert.equal(doc.settings.payroll.latesPerDayCut, 3, 'stored rules must be untouched');
  });

  test('not even the owner edits them here — there is one door, and it is /hr/payroll/rules', async () => {
    const { doc } = await patch('owner', { settings: { payroll: { latesPerDayCut: 7 } } });
    assert.equal(doc.settings.payroll.latesPerDayCut, 3);
  });

  test('the rest of a settings save still lands', async () => {
    const { res, doc } = await patch('owner', { settings: { payroll: { latesPerDayCut: 7 }, tableSessionIdleTimeoutMinutes: 45 } });
    assert.equal(res.statusCode, 200);
    assert.equal(doc.settings.tableSessionIdleTimeoutMinutes, 45);
    assert.equal(doc.settings.payroll.latesPerDayCut, 3);
  });
});
