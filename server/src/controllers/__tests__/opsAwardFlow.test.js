import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createAward', () => {
  let mongod, OpsAward, Staff, createAward, listAwards, rid, ramesh, otherOutletStaff;

  const res = () => {
    const r = { code: 200, body: null };
    r.status = (c) => { r.code = c; return r; };
    r.json = (b) => { r.body = b; return r; };
    return r;
  };
  const next = (err) => { if (err) throw err; };
  const req = (body, query = {}) => ({
    params: { restaurantId: String(rid) }, body, query,
    user: { id: String(new mongoose.Types.ObjectId()), role: 'manager', email: 'asha@x.com' },
  });

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    OpsAward = (await import('../../models/OpsAward.js')).default;
    Staff = (await import('../../models/Staff.js')).default;
    ({ createAward, listAwards } = await import('../opsAward.controller.js'));
    await OpsAward.syncIndexes();

    rid = new mongoose.Types.ObjectId();
    const s = await Staff.create({ restaurantId: rid, name: 'Ramesh', role: 'kitchen', email: 'ramesh@x.com', passwordHash: 'x'.repeat(20) });
    ramesh = s._id;
    const other = await Staff.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Outsider', role: 'kitchen', email: 'out@x.com', passwordHash: 'x'.repeat(20) });
    otherOutletStaff = other._id;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  test('records the award and SNAPSHOTS the name', async () => {
    const r = res();
    await createAward(req({ staffId: String(ramesh), periodFrom: '2026-07-01', periodTo: '2026-07-31', reason: 'Best month' }), r, next);
    assert.equal(r.code, 201);
    assert.equal(r.body.award.staffName, 'Ramesh');
    assert.equal(r.body.award.reason, 'Best month');
  });

  test('a second click returns the first award, not a duplicate or an error', async () => {
    const r = res();
    await createAward(req({ staffId: String(ramesh), periodFrom: '2026-07-01', periodTo: '2026-07-31', reason: 'clicked twice' }), r, next);
    assert.equal(r.code, 200, 'not a 500 from the unique index');
    assert.equal(r.body.alreadyAwarded, true);
    assert.equal(r.body.award.reason, 'Best month', 'the first reason stands');
    assert.equal(await OpsAward.countDocuments({ restaurantId: rid }), 1);
  });

  test("another outlet's staff cannot be awarded from here", async () => {
    // staffId is attacker-controlled, so the lookup is scoped to THIS outlet:
    // a stranger must MISS, not match-then-be-named on someone else's record.
    const r = res();
    await createAward(req({ staffId: String(otherOutletStaff), periodFrom: '2026-07-01', periodTo: '2026-07-31' }), r, next);
    assert.equal(r.code, 404);
    assert.equal(await OpsAward.countDocuments({ restaurantId: rid }), 1);
  });

  test('a different period for the same person is a new award', async () => {
    const r = res();
    await createAward(req({ staffId: String(ramesh), periodFrom: '2026-08-01', periodTo: '2026-08-31' }), r, next);
    assert.equal(r.code, 201);
    // 2 awards, 1 person, 2 periods, 1 outlet — the counts differ on purpose.
    assert.equal(await OpsAward.countDocuments({ restaurantId: rid }), 2);
  });

  test('listing by range OVERLAPS rather than requires containment', async () => {
    // A July award is relevant to a report covering the 15th-20th. Requiring
    // containment would hide it from exactly the screen it belongs on.
    const r = res();
    await listAwards(req({}, { from: '2026-07-15', to: '2026-07-20' }), r, next);
    assert.equal(r.body.awards.length, 1);
    assert.equal(r.body.awards[0].periodFrom, '2026-07-01');
  });

  test('a range outside every award returns none', async () => {
    const r = res();
    await listAwards(req({}, { from: '2026-01-01', to: '2026-01-31' }), r, next);
    assert.equal(r.body.awards.length, 0);
  });
});
