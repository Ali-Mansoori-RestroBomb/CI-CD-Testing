// server/src/models/hrKiosk.schema.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, StaffEmployment;

const makeRestaurant = (over = {}) => ({
  name: 'Test Cafe',
  owner: { name: 'O', email: `o${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
  ...over,
});

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('./Restaurant.js')).default;
  StaffEmployment = (await import('./StaffEmployment.js')).default;
  await Restaurant.createIndexes();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await Promise.all([Restaurant.deleteMany({}), StaffEmployment.deleteMany({})]); });

describe('Restaurant.hrKiosks', () => {
  test('stores a paired kiosk', async () => {
    const r = await Restaurant.create(makeRestaurant({
      hrKiosks: [{ token: 't1', deviceId: 'tab-1', deviceLabel: 'Counter tablet' }],
    }));
    assert.equal(r.hrKiosks[0].deviceId, 'tab-1');
    assert.ok(r.hrKiosks[0].createdAt);
  });

  test('requires token and deviceId — a row without deviceId cannot be revoked', async () => {
    await assert.rejects(() => Restaurant.create(makeRestaurant({ hrKiosks: [{ token: 't1' }] })));
  });

  test('defaults to undefined, so existing restaurants gain no empty array', async () => {
    const r = await Restaurant.create(makeRestaurant());
    assert.equal(r.hrKiosks, undefined);
  });

  test('a kiosk token is globally unique — a cloned outlet must fail loudly', async () => {
    await Restaurant.create(makeRestaurant({ hrKiosks: [{ token: 'shared', deviceId: 'a' }] }));
    await assert.rejects(
      () => Restaurant.create(makeRestaurant({ hrKiosks: [{ token: 'shared', deviceId: 'b' }] })),
      (e) => e.code === 11000,
    );
  });
});

describe('Restaurant.settings.hrSelfMarking', () => {
  test('defaults to disabled with a 10 metre fence', async () => {
    const r = await Restaurant.create(makeRestaurant());
    assert.equal(r.settings.hrSelfMarking.enabled, false);
    assert.equal(r.settings.hrSelfMarking.fenceMeters, 10);
  });

  test('refuses a fence of zero or less', async () => {
    await assert.rejects(() => Restaurant.create(makeRestaurant({
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 0 } },
    })));
  });
});

describe('StaffEmployment.selfConsent', () => {
  test('is absent until the person consents', async () => {
    const e = await StaffEmployment.create({
      restaurantId: new mongoose.Types.ObjectId(), staffId: new mongoose.Types.ObjectId(),
      wageBasis: 'monthly', wageAmount: 1000, dutyStart: '09:00', dutyEnd: '18:00',
    });
    assert.equal(e.selfConsent?.acceptedAt ?? null, null);
  });

  // The version here is deliberately an arbitrary string, NOT `CONSENT_VERSION`:
  // the schema stores whatever the controller hands it and has no opinion about
  // which notice is current. (It must not read 'v1' either — nothing in this
  // repo should name 'v1' as a live consent version; see selfMark.controller.js.)
  test('records when and which version was accepted', async () => {
    const e = await StaffEmployment.create({
      restaurantId: new mongoose.Types.ObjectId(), staffId: new mongoose.Types.ObjectId(),
      wageBasis: 'monthly', wageAmount: 1000, dutyStart: '09:00', dutyEnd: '18:00',
      selfConsent: { acceptedAt: new Date(), acceptedVersion: 'notice-xyz' },
    });
    assert.equal(e.selfConsent.acceptedVersion, 'notice-xyz');
  });
});
