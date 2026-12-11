// server/src/controllers/staffListNoWages.test.js
//
// A PERMANENT guard, not a one-off. `staff.controller.js:list` projects with a
// BLACKLIST (`-passwordHash`), so any field ever added to `Staff` is returned to
// every manager automatically. This test fails the moment somebody moves wage
// data onto Staff "for convenience".
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, Restaurant, staffCtrl, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  staffCtrl = await import('./staff.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), StaffEmployment.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  const s = await Staff.create({
    restaurantId: rid, name: 'Ramesh', phone: '9876543210', passwordHash: 'x', role: 'kitchen',
  });
  await StaffEmployment.create({
    restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 18000,
    dutyStart: '09:00', dutyEnd: '17:00',
  });
});

describe('staff.list never leaks compensation', () => {
  test('no wage field appears anywhere in the payload a manager receives', async () => {
    const res = mockRes();
    await staffCtrl.list({
      params: { restaurantId: rid },
      user: { id: rid, role: 'manager', restaurantId: rid },
    }, res, next);

    const json = JSON.stringify(res.body);
    for (const banned of ['wageAmount', 'wageBasis', '18000']) {
      assert.equal(json.includes(banned), false, `staff.list leaked "${banned}"`);
    }
  });
});
