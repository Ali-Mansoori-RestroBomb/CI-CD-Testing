import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, PO, mod;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'poV2ModelTest' });
  mod = await import('./PurchaseOrder.js');
  PO = mod.default;
  await PO.init(); // build the unique index before the race test relies on it
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await PO.deleteMany({}); });

const line = () => ({ ingredientId: new mongoose.Types.ObjectId(), name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 });

describe('PurchaseOrderV2', () => {
  it('(a) numbers are per restaurant and sequential', async () => {
    const a = await mod.createWithNumber({ restaurantId: RID, lines: [line()] });
    const b = await mod.createWithNumber({ restaurantId: RID, lines: [line()] });
    const other = await mod.createWithNumber({ restaurantId: new mongoose.Types.ObjectId(), lines: [line()] });
    assert.deepEqual([a.poNumber, b.poNumber, other.poNumber], ['PO-0001', 'PO-0002', 'PO-0001']);
  });

  it('(b) five concurrent creates get five distinct numbers', async () => {
    const made = await Promise.all(Array.from({ length: 5 }, () => mod.createWithNumber({ restaurantId: RID, lines: [line()] })));
    assert.equal(new Set(made.map((p) => p.poNumber)).size, 5);
  });

  it('(c) continues after the highest existing number, including a migrated one', async () => {
    await PO.create({ restaurantId: RID, poNumber: 'PO-0041', lines: [line()] });
    const next = await mod.createWithNumber({ restaurantId: RID, lines: [line()] });
    assert.equal(next.poNumber, 'PO-0042');
  });

  it('(d) defaults: draft, manual, not sent, receiveSeq 0', async () => {
    const p = await mod.createWithNumber({ restaurantId: RID, lines: [line()] });
    assert.equal(p.status, 'draft');
    assert.equal(p.source, 'manual');
    assert.equal(p.sentVia, null);
    assert.equal(p.receiveSeq, 0);
    assert.equal(p.lines[0].receivedQty, 0);
    assert.ok(p.lines[0]._id, 'lines carry an _id so receive can address them');
  });

  it('(e) rejects a negative quantity or cost', async () => {
    await assert.rejects(PO.create({ restaurantId: RID, poNumber: 'PO-9', lines: [{ ...line(), orderedQty: -1 }] }));
    await assert.rejects(PO.create({ restaurantId: RID, poNumber: 'PO-8', lines: [{ ...line(), unitCost: -1 }] }));
  });
});
