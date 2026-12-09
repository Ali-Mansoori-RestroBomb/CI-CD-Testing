// Tests for table.controller.remove — delete a Fast POS spot (guarded against open sessions).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Table from '../models/Table.js';
import TableSession from '../models/TableSession.js';
import { remove } from './table.controller.js';

let mongo;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
beforeEach(async () => {
  await Table.deleteMany({});
  await TableSession.deleteMany({});
});

function mockRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}
function reqFor(rid, tableId) {
  return {
    params: { restaurantId: String(rid), tableId: String(tableId) },
    user: { restaurantId: String(rid) },
  };
}

test('deletes a free spot', async () => {
  const rid = new mongoose.Types.ObjectId();
  const t = await Table.create({ restaurantId: rid, tableNumber: 5, qrToken: `tok_${Date.now()}_a` });
  const res = mockRes();
  let nextErr = null;
  await remove(reqFor(rid, t._id), res, (e) => { nextErr = e; });
  assert.equal(nextErr, null);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(await Table.countDocuments({ _id: t._id }), 0);
});

test('refuses to delete a spot with an open session (409)', async () => {
  const rid = new mongoose.Types.ObjectId();
  const t = await Table.create({ restaurantId: rid, tableNumber: 6, qrToken: `tok_${Date.now()}_b` });
  await TableSession.create({ restaurantId: rid, tableId: t._id }); // endedAt unset = open
  const res = mockRes();
  await remove(reqFor(rid, t._id), res, () => {});
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /active order/i);
  assert.equal(await Table.countDocuments({ _id: t._id }), 1); // still present
});

test('a closed (ended) session does not block deletion', async () => {
  const rid = new mongoose.Types.ObjectId();
  const t = await Table.create({ restaurantId: rid, tableNumber: 7, qrToken: `tok_${Date.now()}_c` });
  await TableSession.create({ restaurantId: rid, tableId: t._id, endedAt: new Date() });
  const res = mockRes();
  await remove(reqFor(rid, t._id), res, () => {});
  assert.equal(res.statusCode, 200);
  assert.equal(await Table.countDocuments({ _id: t._id }), 0);
});

test('404 for an unknown spot', async () => {
  const rid = new mongoose.Types.ObjectId();
  const res = mockRes();
  await remove(reqFor(rid, new mongoose.Types.ObjectId()), res, () => {});
  assert.equal(res.statusCode, 404);
});

test('cannot delete another restaurant’s spot (403)', async () => {
  const ridA = new mongoose.Types.ObjectId();
  const ridB = new mongoose.Types.ObjectId();
  const t = await Table.create({ restaurantId: ridA, tableNumber: 8, qrToken: `tok_${Date.now()}_d` });
  // req.user is ridB but params target ridA's table → assertRestaurantMatch throws 403 via next()
  const res = mockRes();
  let nextErr = null;
  await remove(
    { params: { restaurantId: String(ridA), tableId: String(t._id) }, user: { restaurantId: String(ridB) } },
    res,
    (e) => { nextErr = e; }
  );
  assert.ok(nextErr, 'expected an error passed to next()');
  assert.equal(nextErr.status, 403);
  assert.equal(await Table.countDocuments({ _id: t._id }), 1); // untouched
});
