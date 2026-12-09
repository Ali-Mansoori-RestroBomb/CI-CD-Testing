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

  // A manager can set up a person's duty pattern but not their pay, so a
  // record must be able to exist before anyone has decided the wage. The
  // person is then set up but NOT payable — project C must treat a missing
  // wage as "cannot pay, surface it", never as zero.
  test('can be created without a wage, for a manager to set up the duty pattern', async () => {
    const { wageBasis, wageAmount, ...noWage } = base();
    const doc = await StaffEmployment.create(noWage);
    assert.equal(doc.wageBasis, undefined);
    assert.equal(doc.wageAmount, undefined);
    assert.equal(doc.dutyStart, '09:00', 'the rest of the record is still required and still saved');
  });

  test('still requires the duty pattern even when the wage is absent', async () => {
    const { wageBasis, wageAmount, dutyStart, ...noDuty } = base();
    await assert.rejects(() => StaffEmployment.create(noDuty));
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
