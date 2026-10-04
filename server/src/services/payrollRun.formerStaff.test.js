// BUG-022: a pay line for someone whose Staff login was deleted came back with
// name '' — and the payroll page fell back to printing the raw ObjectId. The
// run now recovers the name, or says plainly that the person has left.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import PayRun from '../models/PayRun.js';
import { buildDraft } from './payrollRun.service.js';
import { buildPayoutRows } from './payoutSheet.service.js';
import { FORMER_STAFF_LABEL, displayNameFor } from '../utils/formerStaff.js';
import { PERIOD, wipe, seedRestaurant, seedPerson, seedLockedDays } from './__tests__/payrollFixtures.js';

let mongo, rid;
before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await wipe(); rid = await seedRestaurant(); });

const lineFor = (draft, staffId) => draft.lines.find((l) => String(l.staffId) === String(staffId));

// A removed or deactivated person with no register row this month has nothing
// owed and is not a line (payrollRun.service.js:payableEmployments), so each
// person here worked one locked day — enough to be on the run and be named.
const workedOneDay = (p) => seedLockedDays(rid, { 1: [{ staffId: p.staffId }] });

describe('displayNameFor (pure)', () => {
  test('a live Staff doc wins, even over a snapshot', () => {
    assert.deepEqual(displayNameFor({ staff: { name: 'Ramesh' }, employment: { formerName: 'Old' } }), { name: 'Ramesh', former: false });
  });
  test('a deleted person falls back to formerName, then snapshot, then the label', () => {
    assert.equal(displayNameFor({ employment: { formerName: 'Ramesh' }, snapshot: 'X' }).name, 'Ramesh');
    assert.equal(displayNameFor({ employment: {}, snapshot: 'Sunita' }).name, 'Sunita');
    assert.equal(displayNameFor({ employment: {}, snapshot: FORMER_STAFF_LABEL }).name, FORMER_STAFF_LABEL);
    assert.deepEqual(displayNameFor({}), { name: FORMER_STAFF_LABEL, former: true });
  });
});

describe('buildDraft — names for removed staff (BUG-022)', () => {
  test('a deactivated (not deleted) person keeps their real name', async () => {
    const p = await seedPerson(rid, 'Ramesh');
    await workedOneDay(p);
    await Staff.updateOne({ _id: p.staffId }, { $set: { isActive: false } });
    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(lineFor(draft, p.staffId).name, 'Ramesh');
  });

  test('a deleted person is named from the formerName snapshot', async () => {
    const p = await seedPerson(rid, 'Ramesh');
    await workedOneDay(p);
    await StaffEmployment.updateOne({ staffId: p.staffId }, { $set: { formerName: 'Ramesh' } });
    await Staff.deleteOne({ _id: p.staffId });
    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(lineFor(draft, p.staffId).name, 'Ramesh');
  });

  test('deleted before snapshots existed: the name an earlier run copied is reused', async () => {
    const p = await seedPerson(rid, 'Sunita');
    await workedOneDay(p);
    await PayRun.create({
      restaurantId: rid, period: { year: 2026, month: 8 }, status: 'paid', rulesSnapshot: {},
      lines: [{ staffId: p.staffId, name: 'Sunita' }],
    });
    await Staff.deleteOne({ _id: p.staffId });
    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(lineFor(draft, p.staffId).name, 'Sunita');
  });

  test('nothing recoverable: the plain label — never the ObjectId', async () => {
    const p = await seedPerson(rid, 'Ghost');
    await workedOneDay(p);
    await Staff.deleteOne({ _id: p.staffId });
    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const line = lineFor(draft, p.staffId);
    assert.equal(line.name, FORMER_STAFF_LABEL);
    assert.ok(!line.name.includes(String(p.staffId)));
  });

  test('another restaurant’s run is never a source of the name', async () => {
    const p = await seedPerson(rid, 'Ghost');
    await workedOneDay(p);
    const other = await seedRestaurant();
    await PayRun.create({
      restaurantId: other, period: { year: 2026, month: 8 }, rulesSnapshot: {},
      lines: [{ staffId: p.staffId, name: 'Leaked' }],
    });
    await Staff.deleteOne({ _id: p.staffId });
    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(lineFor(draft, p.staffId).name, FORMER_STAFF_LABEL);
  });
});

describe('payout sheet', () => {
  test('an unnamed line (a run computed before this fix) reads as the label', () => {
    const rows = buildPayoutRows({
      run: { _id: 'r1', period: { year: 2026, month: 9 }, lines: [{ staffId: 'S1', name: '', netPay: 100 }] },
      employments: [{ staffId: 'S1', bankAccountNumber: '1', bankIfsc: 'X' }],
    });
    assert.equal(rows[0].name, FORMER_STAFF_LABEL);
  });
});
