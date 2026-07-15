// Tests for table.controller.transferSession
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Table from '../models/Table.js';
import TableSession from '../models/TableSession.js';
import Order from '../models/Order.js';
import { transferSession } from './table.controller.js';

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
  await Order.deleteMany({});
});

function mockRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

function reqFor(rid, tableId, body = {}) {
  return {
    params: { restaurantId: String(rid), tableId: String(tableId) },
    user: { restaurantId: String(rid) },
    body,
    app: { get: () => null },
  };
}

test('transfers session and all orders to free target table', async () => {
  const rid = new mongoose.Types.ObjectId();
  const src = await Table.create({ restaurantId: rid, tableNumber: 3, qrToken: `tok_src_${Date.now()}` });
  const tgt = await Table.create({ restaurantId: rid, tableNumber: 7, qrToken: `tok_tgt_${Date.now()}` });
  const session = await TableSession.create({ restaurantId: rid, tableId: src._id });
  await Order.create({ restaurantId: rid, tableId: src._id, sessionId: session._id, tableNumber: 3, items: [], orderType: 'dine_in', status: 'received' });
  await Order.create({ restaurantId: rid, tableId: src._id, sessionId: session._id, tableNumber: 3, items: [], orderType: 'dine_in', status: 'preparing' });

  const res = mockRes();
  let nextErr = null;
  await transferSession(reqFor(rid, src._id, { targetTableId: String(tgt._id) }), res, (e) => { nextErr = e; });

  assert.equal(nextErr, null, 'no error');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.movedOrders, 2);

  // Source table now free
  const openOnSrc = await TableSession.findOne({ restaurantId: rid, tableId: src._id, endedAt: null });
  assert.equal(openOnSrc, null, 'source must be free');

  // Target table occupied
  const openOnTgt = await TableSession.findOne({ restaurantId: rid, tableId: tgt._id, endedAt: null });
  assert.ok(openOnTgt, 'target must be occupied');
  assert.equal(String(openOnTgt.tableId), String(tgt._id));

  // All orders moved
  const ordersOnSrc = await Order.countDocuments({ sessionId: session._id, tableId: src._id });
  assert.equal(ordersOnSrc, 0);
  const ordersOnTgt = await Order.find({ sessionId: session._id, tableId: tgt._id }).lean();
  assert.equal(ordersOnTgt.length, 2);
  for (const o of ordersOnTgt) {
    assert.equal(o.tableNumber, 7);
  }
});

test('400 — no open session on source table', async () => {
  const rid = new mongoose.Types.ObjectId();
  const src = await Table.create({ restaurantId: rid, tableNumber: 1, qrToken: `tok_no_sess_${Date.now()}` });
  const tgt = await Table.create({ restaurantId: rid, tableNumber: 2, qrToken: `tok_no_sess_tgt_${Date.now()}` });
  const res = mockRes();
  await transferSession(reqFor(rid, src._id, { targetTableId: String(tgt._id) }), res, () => {});
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /no open order/i);
});

test('409 — target table is occupied', async () => {
  const rid = new mongoose.Types.ObjectId();
  const src = await Table.create({ restaurantId: rid, tableNumber: 4, qrToken: `tok_occ_src_${Date.now()}` });
  const tgt = await Table.create({ restaurantId: rid, tableNumber: 5, qrToken: `tok_occ_tgt_${Date.now()}` });
  await TableSession.create({ restaurantId: rid, tableId: src._id });
  await TableSession.create({ restaurantId: rid, tableId: tgt._id }); // target is occupied
  const res = mockRes();
  await transferSession(reqFor(rid, src._id, { targetTableId: String(tgt._id) }), res, () => {});
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /occupied/i);
});

test('400 — same table as source', async () => {
  const rid = new mongoose.Types.ObjectId();
  const src = await Table.create({ restaurantId: rid, tableNumber: 9, qrToken: `tok_same_${Date.now()}` });
  const res = mockRes();
  await transferSession(reqFor(rid, src._id, { targetTableId: String(src._id) }), res, () => {});
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /different/i);
});

test('400 — targetTableId is not a valid ObjectId', async () => {
  const rid = new mongoose.Types.ObjectId();
  const src = await Table.create({ restaurantId: rid, tableNumber: 6, qrToken: `tok_badid_${Date.now()}` });
  const res = mockRes();
  await transferSession(reqFor(rid, src._id, { targetTableId: 'not-an-id' }), res, () => {});
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /valid id/i);
});

test('403 — wrong restaurant', async () => {
  const ridA = new mongoose.Types.ObjectId();
  const ridB = new mongoose.Types.ObjectId();
  const src = await Table.create({ restaurantId: ridA, tableNumber: 11, qrToken: `tok_403_${Date.now()}` });
  const tgt = await Table.create({ restaurantId: ridA, tableNumber: 12, qrToken: `tok_403b_${Date.now()}` });
  const res = mockRes();
  let nextErr = null;
  await transferSession(
    { params: { restaurantId: String(ridA), tableId: String(src._id) }, user: { restaurantId: String(ridB) }, body: { targetTableId: String(tgt._id) }, app: { get: () => null } },
    res,
    (e) => { nextErr = e; }
  );
  assert.ok(nextErr);
  assert.equal(nextErr.status, 403);
});

// ── Merge (target occupied) ───────────────────────────────────────────────────

test('409 with canMerge when target is occupied and merge not requested', async () => {
  const rid = new mongoose.Types.ObjectId();
  const src = await Table.create({ restaurantId: rid, tableNumber: 3, qrToken: `tok_m1a_${Date.now()}` });
  const tgt = await Table.create({ restaurantId: rid, tableNumber: 7, qrToken: `tok_m1b_${Date.now()}` });
  const sSrc = await TableSession.create({ restaurantId: rid, tableId: src._id });
  await TableSession.create({ restaurantId: rid, tableId: tgt._id });
  await Order.create({ restaurantId: rid, tableId: src._id, sessionId: sSrc._id, tableNumber: 3, items: [], orderType: 'dine_in', status: 'received' });

  const res = mockRes();
  await transferSession(reqFor(rid, src._id, { targetTableId: String(tgt._id) }), res, () => {});
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.canMerge, true, 'client is told a merge is possible');
});

test('merge (occupied target): one bill, BOTH tables stay occupied', async () => {
  const rid = new mongoose.Types.ObjectId();
  const src = await Table.create({ restaurantId: rid, tableNumber: 3, qrToken: `tok_m2a_${Date.now()}` });
  const tgt = await Table.create({ restaurantId: rid, tableNumber: 7, qrToken: `tok_m2b_${Date.now()}` });
  const sSrc = await TableSession.create({ restaurantId: rid, tableId: src._id, customerName: 'Ravi' });
  const sTgt = await TableSession.create({ restaurantId: rid, tableId: tgt._id });
  await Order.create({ restaurantId: rid, tableId: src._id, sessionId: sSrc._id, tableNumber: 3, items: [], orderType: 'dine_in', status: 'received' });
  await Order.create({ restaurantId: rid, tableId: src._id, sessionId: sSrc._id, tableNumber: 3, items: [], orderType: 'dine_in', status: 'preparing' });
  await Order.create({ restaurantId: rid, tableId: tgt._id, sessionId: sTgt._id, tableNumber: 7, items: [], orderType: 'dine_in', status: 'received' });

  const res = mockRes();
  let nextErr = null;
  await transferSession(reqFor(rid, src._id, { targetTableId: String(tgt._id), merge: true }), res, (e) => { nextErr = e; });

  assert.equal(nextErr, null);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.merged, true);
  assert.equal(res.body.movedOrders, 2);

  const targetOrders = await Order.find({ restaurantId: rid, sessionId: sTgt._id }).lean();
  assert.equal(targetOrders.length, 3, 'one combined bill — target session owns all three orders');
  const srcOrder = targetOrders.find((o) => o.tableNumber === 3);
  assert.ok(srcOrder, 'moved orders keep their own table tag — the group sits at both tables');

  const openTgt = await TableSession.findById(sTgt._id).lean();
  assert.equal(openTgt.endedAt ?? null, null, 'combined session stays open');
  assert.ok(openTgt.mergedTableIds.map(String).includes(String(src._id)),
    'source TABLE stays part of the seating (occupied) via the merge link');
  const closedSrc = await TableSession.findById(sSrc._id).lean();
  assert.ok(closedSrc.endedAt, 'the duplicate source session itself is closed');
});

test('merge (free target): links the table onto this seating — no orders move', async () => {
  const rid = new mongoose.Types.ObjectId();
  const src = await Table.create({ restaurantId: rid, tableNumber: 3, qrToken: `tok_m4a_${Date.now()}` });
  const tgt = await Table.create({ restaurantId: rid, tableNumber: 4, qrToken: `tok_m4b_${Date.now()}` });
  const sSrc = await TableSession.create({ restaurantId: rid, tableId: src._id });
  await Order.create({ restaurantId: rid, tableId: src._id, sessionId: sSrc._id, tableNumber: 3, items: [], orderType: 'dine_in', status: 'received' });

  const res = mockRes();
  await transferSession(reqFor(rid, src._id, { targetTableId: String(tgt._id), merge: true }), res, () => {});
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.merged, true);
  assert.equal(res.body.linked, true);
  assert.equal(res.body.movedOrders, 0);

  const sess = await TableSession.findById(sSrc._id).lean();
  assert.equal(sess.endedAt ?? null, null, 'seating stays open');
  assert.ok(sess.mergedTableIds.map(String).includes(String(tgt._id)), 'free table joined the seating');

  // A punch on the linked table lands on the SAME session (one bill).
  const { upsertOpenSession } = await import('./order.controller.js');
  const joined = await upsertOpenSession({ restaurantId: rid, tableId: tgt._id });
  assert.equal(String(joined._id), String(sSrc._id), 'linked table resolves to the group session');
});

test('plain transfer of a merged seating clears the links (old joined tables free up)', async () => {
  const rid = new mongoose.Types.ObjectId();
  const src = await Table.create({ restaurantId: rid, tableNumber: 3, qrToken: `tok_m5a_${Date.now()}` });
  const joinedTbl = await Table.create({ restaurantId: rid, tableNumber: 4, qrToken: `tok_m5b_${Date.now()}` });
  const tgt = await Table.create({ restaurantId: rid, tableNumber: 9, qrToken: `tok_m5c_${Date.now()}` });
  const sSrc = await TableSession.create({ restaurantId: rid, tableId: src._id, mergedTableIds: [joinedTbl._id] });
  await Order.create({ restaurantId: rid, tableId: src._id, sessionId: sSrc._id, tableNumber: 3, items: [], orderType: 'dine_in', status: 'received' });

  const res = mockRes();
  await transferSession(reqFor(rid, src._id, { targetTableId: String(tgt._id) }), res, () => {});
  assert.equal(res.statusCode, 200);
  const sess = await TableSession.findById(sSrc._id).lean();
  assert.equal(String(sess.tableId), String(tgt._id));
  assert.ok(!sess.mergedTableIds || sess.mergedTableIds.length === 0, 'links cleared — the group moved wholly');
});

test('merge into a settled target is refused', async () => {
  const rid = new mongoose.Types.ObjectId();
  const src = await Table.create({ restaurantId: rid, tableNumber: 3, qrToken: `tok_m3a_${Date.now()}` });
  const tgt = await Table.create({ restaurantId: rid, tableNumber: 7, qrToken: `tok_m3b_${Date.now()}` });
  const sSrc = await TableSession.create({ restaurantId: rid, tableId: src._id });
  await TableSession.create({ restaurantId: rid, tableId: tgt._id, payment: { status: 'paid' } });
  await Order.create({ restaurantId: rid, tableId: src._id, sessionId: sSrc._id, tableNumber: 3, items: [], orderType: 'dine_in', status: 'received' });

  const res = mockRes();
  await transferSession(reqFor(rid, src._id, { targetTableId: String(tgt._id), merge: true }), res, () => {});
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /settled/i);
});
