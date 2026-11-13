import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, OpsProcess, OpsRun, OpsTask, OpsOutcome, OpsDayClose, Restaurant, Staff, StaffEmployment, DailyAttendance;
let closeDay, datesToClose, closeAllRestaurants;
const YMD = '2026-10-20';
const NOW = new Date('2026-10-25T06:30:00Z'); // 12:00 IST on the 25th

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  OpsProcess = (await import('../models/OpsProcess.js')).default;
  OpsRun = (await import('../models/OpsRun.js')).default;
  OpsTask = (await import('../models/OpsTask.js')).default;
  OpsOutcome = (await import('../models/OpsOutcome.js')).default;
  OpsDayClose = (await import('../models/OpsDayClose.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  ({ closeDay, datesToClose, closeAllRestaurants } = await import('./opsCloseDay.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => {
  await Promise.all([OpsProcess, OpsRun, OpsTask, OpsOutcome, OpsDayClose, Restaurant, Staff, StaffEmployment, DailyAttendance].map((m) => m.deleteMany({})));
});

let n = 0;
const mkRestaurant = (over = {}) => {
  n += 1;
  return Restaurant.create({
    name: `R${n}`, owner: { name: 'O', email: `o${n}@x.co`, phone: '9999999999', passwordHash: 'h' }, flags: { ops: true, opsIncentives: true },
    settings: { opsIncentives: { judgeFrom: '2026-10-20' } }, ...over,
  });
};
const seedItems = (rid) => OpsProcess.create({ restaurantId: rid, name: 'Open', tasks: [
  { label: 'Open the till', category: 'opening', recurrence: { kind: 'daily' } },
] });

test('closeDay writes outcomes and an OpsDayClose', async () => {
  const r = await mkRestaurant();
  await seedItems(r._id);
  const res = await closeDay(r._id, YMD);
  assert.ok(res.outcomes > 0);
  assert.equal(res.cases, 0);
  assert.equal(await OpsOutcome.countDocuments({ restaurantId: r._id, ymd: YMD }), res.outcomes);
  const close = await OpsDayClose.findOne({ restaurantId: r._id, ymd: YMD });
  assert.equal(close.counts.outcomes, res.outcomes);
});

test('closeDay calls an injected fireRules and records its created count', async () => {
  const r = await mkRestaurant();
  await seedItems(r._id);
  const res = await closeDay(r._id, YMD, { fireRules: async () => ({ created: 3 }) });
  assert.equal(res.cases, 3);
  assert.equal((await OpsDayClose.findOne({ restaurantId: r._id, ymd: YMD })).counts.cases, 3);
});

test('closeDay twice for the same date writes nothing new', async () => {
  const r = await mkRestaurant();
  await seedItems(r._id);
  const a = await closeDay(r._id, YMD);
  const b = await closeDay(r._id, YMD);
  assert.equal(await OpsOutcome.countDocuments({ restaurantId: r._id }), a.outcomes);
  assert.equal(await OpsDayClose.countDocuments({ restaurantId: r._id }), 1);
  assert.ok(b.skipped || b.outcomes === a.outcomes);
});

test('datesToClose on 2026-10-25 with judgeFrom 2026-10-20 and nothing closed returns 10-20..10-23', async () => {
  const r = await mkRestaurant();
  assert.deepEqual(await datesToClose(r, NOW), ['2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23']);
});

test('datesToClose skips already-closed dates and honours an unset judgeFrom', async () => {
  const r = await mkRestaurant();
  await OpsDayClose.create({ restaurantId: r._id, ymd: '2026-10-21' });
  assert.deepEqual(await datesToClose(r, NOW), ['2026-10-20', '2026-10-22', '2026-10-23']);
  const unset = await mkRestaurant({ settings: {} });
  assert.deepEqual(await datesToClose(unset, NOW), []);
});

test('datesToClose never returns more than 7 dates, oldest first', async () => {
  const r = await mkRestaurant({ settings: { opsIncentives: { judgeFrom: '2026-09-01' } } });
  const d = await datesToClose(r, NOW);
  assert.equal(d.length, 7);
  assert.equal(d[0], '2026-09-01');
  assert.equal(d[6], '2026-09-07');
});

test('closeAllRestaurants skips a store without flags.opsIncentives and survives one failing', async () => {
  const on = await mkRestaurant();
  const off = await mkRestaurant({ flags: { ops: true, opsIncentives: false } });
  await seedItems(on._id);
  await seedItems(off._id);
  const calls = [];
  await closeAllRestaurants(NOW, { fireRules: async (rid) => { calls.push(String(rid)); throw new Error('boom'); } });
  assert.equal(await OpsDayClose.countDocuments({ restaurantId: off._id }), 0);
  assert.ok(calls.every((c) => c === String(on._id)));
  // fireRules failing means the date is not marked closed, but nothing threw out.
  const closed = await closeAllRestaurants(NOW);
  assert.ok(await OpsDayClose.countDocuments({ restaurantId: on._id }) >= 4);
  assert.ok(closed);
});

test('closeAllRestaurants skips a store with incentives on but Ops itself off', async () => {
  const noOps = await mkRestaurant({ flags: { ops: false, opsIncentives: true } });
  await seedItems(noOps._id);
  const out = await closeAllRestaurants(NOW);
  assert.equal(out.stores, 0);
  assert.equal(await OpsDayClose.countDocuments({ restaurantId: noOps._id }), 0);
  assert.equal(await OpsOutcome.countDocuments({ restaurantId: noOps._id }), 0);
});
