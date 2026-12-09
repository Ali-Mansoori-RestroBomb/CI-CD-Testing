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
import { patchMe, getMe } from './restaurant.controller.js';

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
    settings: { payroll: { latesPerDayCut: 3 }, tableSessionIdleTimeoutMinutes: 30 },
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

async function getAs(role) {
  const req = { user: { restaurantId: rid, id: rid, role } };
  const res = {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  await getMe(req, res, (e) => { if (e) throw e; });
  return res;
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

// GET /restaurants/me has no :restaurantId, so moduleForPath cannot resolve it
// to the `hr` module and no plan-feature tick reaches it — requireRestaurantAuth
// accepts any staff role. The rules are owner-only through their own route
// (GET/PUT /:restaurantId/hr/payroll/rules); getMe must not hand them out
// wholesale to a manager, cashier or kitchen login that loads the dashboard shell.
describe('GET /restaurants/me hides settings.payroll from non-owners', () => {
  test('a manager sees the rest of settings but not the payroll rules', async () => {
    const res = await getAs('manager');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.settings.payroll, undefined, 'the leak surface is the RESPONSE, not the DB');
    assert.equal(res.body.settings.tableSessionIdleTimeoutMinutes, 30, 'the strip must be surgical, not the whole settings block');
  });

  test('the owner sees the rules, intact', async () => {
    const res = await getAs('owner');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.settings.payroll.latesPerDayCut, 3);
  });
});
