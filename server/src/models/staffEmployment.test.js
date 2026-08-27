import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, StaffEmployment;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  StaffEmployment = (await import('./StaffEmployment.js')).default;
  await StaffEmployment.syncIndexes();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await StaffEmployment.deleteMany({}); });

const base = () => ({
  restaurantId: new mongoose.Types.ObjectId(),
  staffId: new mongoose.Types.ObjectId(),
  wageBasis: 'monthly',
  wageAmount: 18000,
  dutyStart: '09:00',
  dutyEnd: '17:00',
});

describe('StaffEmployment', () => {
  test('one employment record per staff member', async () => {
    const doc = base();
    await StaffEmployment.create(doc);
    await assert.rejects(
      () => StaffEmployment.create({ ...base(), staffId: doc.staffId }),
      (err) => err.code === 11000
    );
  });

  test('rejects an unknown wage basis', async () => {
    await assert.rejects(() => StaffEmployment.create({ ...base(), wageBasis: 'weekly' }));
  });

  test('rejects a duty time that is not HH:mm', async () => {
    await assert.rejects(() => StaffEmployment.create({ ...base(), dutyStart: '9am' }));
  });

  test('weeklyOff defaults to empty and accepts two days', async () => {
    const a = await StaffEmployment.create(base());
    assert.deepEqual(a.weeklyOff, []);
    const b = await StaffEmployment.create({ ...base(), weeklyOff: [0, 3] });
    assert.deepEqual([...b.weeklyOff], [0, 3]);
  });

  test('rejects a weeklyOff outside 0-6', async () => {
    await assert.rejects(() => StaffEmployment.create({ ...base(), weeklyOff: [7] }));
  });
});
