import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, TableSession, reserveRoundNumbering, finalizeFirstCheck;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: TableSession } = await import('../models/TableSession.js'));
  ({ reserveRoundNumbering, finalizeFirstCheck } = await import('./checkNumber.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await TableSession.deleteMany({}); });

describe('checkNumber.service', () => {
  it('returns null when the session has no check number yet (first round → base)', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId() });
    assert.equal(await reserveRoundNumbering(s), null);
    assert.equal(await reserveRoundNumbering(null), null);
  });

  it('finalizeFirstCheck stamps the session with the base order number', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId() });
    await finalizeFirstCheck(s, { orderNumber: 'ORD-0100' });
    const reloaded = await TableSession.findById(s._id).lean();
    assert.equal(reloaded.checkNumber, 'ORD-0100');
    assert.equal(reloaded.roundCount, 1);
  });

  it('reserveRoundNumbering suffixes subsequent rounds, incrementing roundCount', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId(), checkNumber: 'ORD-0100', roundCount: 1 });
    const r2 = await reserveRoundNumbering(s);
    assert.deepEqual(r2, { orderNumber: 'ORD-0100-2', checkNumber: 'ORD-0100', roundSeq: 2 });
    const r3 = await reserveRoundNumbering(await TableSession.findById(s._id));
    assert.equal(r3.orderNumber, 'ORD-0100-3');
    assert.equal(r3.roundSeq, 3);
  });

  it('concurrent reservations get distinct round seqs (atomic $inc)', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId(), checkNumber: 'ORD-0100', roundCount: 1 });
    const [a, b] = await Promise.all([reserveRoundNumbering(s), reserveRoundNumbering(s)]);
    assert.notEqual(a.roundSeq, b.roundSeq);
    assert.deepEqual([a.roundSeq, b.roundSeq].sort(), [2, 3]);
  });
});
