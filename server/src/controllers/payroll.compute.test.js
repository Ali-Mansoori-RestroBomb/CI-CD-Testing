// server/src/controllers/payroll.compute.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun from '../models/PayRun.js';
import * as ctrl from './payroll.controller.js';
import {
  wipe, seedRestaurant, seedPerson, seedWholeMonth, mockRes, next, ownerReq,
} from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const compute = (y = 2026, m = 9) => {
  const res = mockRes();
  return ctrl.computeRun(ownerReq(rid, { params: { year: String(y), month: String(m) } }), res, next).then(() => res);
};

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await PayRun.init();
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await seedWholeMonth(rid, [staffId]);
});

describe('POST /compute', () => {
  test('creates a draft with lines, totals and the rules it used', async () => {
    const res = await compute();
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.run.status, 'draft');
    assert.equal(res.body.run.lines.length, 1);
    assert.equal(res.body.run.totals.netPay, 30000);
    assert.equal(res.body.run.rulesSnapshot.latesPerDayCut, 3);
    assert.equal(String(res.body.run.computedBy), rid);
  });

  test('recomputing replaces the draft in place — never a second run for the month', async () => {
    await compute();
    const first = await PayRun.findOne({ restaurantId: rid }).lean();
    await seedPerson(rid, 'Sunita');
    const res = await compute();
    assert.equal(await PayRun.countDocuments({ restaurantId: rid }), 1);
    assert.equal(String(res.body.run._id), String(first._id));
    assert.equal(res.body.run.lines.length, 2);
  });

  test('a future month is refused — attendance records what happened', async () => {
    const res = await compute(2099, 1);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /future/i);
  });

  test('a malformed period is refused before anything is read', async () => {
    for (const [y, m] of [['abcd', '9'], ['2026', '13'], ['2026', '0']]) {
      const res = mockRes();
      await ctrl.computeRun(ownerReq(rid, { params: { year: y, month: m } }), res, next);
      assert.equal(res.statusCode, 400, `${y}-${m} must be refused`);
    }
  });

  test('an APPROVED run is not recomputable — its figures are the money that moved', async () => {
    await compute();
    await PayRun.updateOne({ restaurantId: rid }, { $set: { status: 'approved' } });
    const res = await compute();
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error, /approved/i);
  });
});

describe('GET /, GET /:runId, DELETE /:runId', () => {
  test('the list is newest first and carries no lines', async () => {
    await compute(2026, 8);
    await compute(2026, 9);
    const res = mockRes();
    await ctrl.listRuns(ownerReq(rid), res, next);
    assert.deepEqual(res.body.runs.map((r) => r.period.month), [9, 8]);
    assert.equal(res.body.runs[0].lines, undefined, 'the list must not ship every wage in the store');
    assert.equal(res.body.runs[0].totals.netPay, 30000);
  });

  test('reading one run returns its lines', async () => {
    const created = (await compute()).body.run;
    const res = mockRes();
    await ctrl.getRun(ownerReq(rid, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.body.run.lines.length, 1);
  });

  test("another restaurant's run does not resolve", async () => {
    const created = (await compute()).body.run;
    const other = await seedRestaurant();
    const res = mockRes();
    await ctrl.getRun(ownerReq(other, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.statusCode, 404);
  });

  test('a draft is deletable — it has written nothing', async () => {
    const created = (await compute()).body.run;
    const res = mockRes();
    await ctrl.deleteRun(ownerReq(rid, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(await PayRun.countDocuments({ restaurantId: rid }), 0);
  });

  test('an approved run is permanent', async () => {
    const created = (await compute()).body.run;
    await PayRun.updateOne({ _id: created._id }, { $set: { status: 'approved' } });
    const res = mockRes();
    await ctrl.deleteRun(ownerReq(rid, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.statusCode, 409);
    assert.equal(await PayRun.countDocuments({ restaurantId: rid }), 1);
  });
});
