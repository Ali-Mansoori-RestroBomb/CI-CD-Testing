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

  it('finalizeFirstCheck stamps the session with the base order number + daily token + tokenMintedAt', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId() });
    const mintedAt = new Date('2026-08-30T05:00:00.000Z');
    await finalizeFirstCheck(s, { orderNumber: 'ORD-0100', tokenNumber: 7, tokenMintedAt: mintedAt });
    const reloaded = await TableSession.findById(s._id).lean();
    assert.equal(reloaded.checkNumber, 'ORD-0100');
    assert.equal(reloaded.roundCount, 1);
    assert.equal(reloaded.tokenNumber, 7, 'bill token stamped on the session');
    assert.equal(reloaded.tokenMintedAt?.getTime(), mintedAt.getTime(), 'tokenMintedAt stamped on the session too');
  });

  it('reserveRoundNumbering suffixes rounds AND returns the shared bill token (not a new one)', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId(), checkNumber: 'ORD-0100', roundCount: 1, tokenNumber: 7 });
    const r2 = await reserveRoundNumbering(s);
    assert.deepEqual(r2, { orderNumber: 'ORD-0100-2', checkNumber: 'ORD-0100', roundSeq: 2, tokenNumber: 7, tokenMintedAt: null });
    const r3 = await reserveRoundNumbering(await TableSession.findById(s._id));
    assert.equal(r3.orderNumber, 'ORD-0100-3');
    assert.equal(r3.roundSeq, 3);
    assert.equal(r3.tokenNumber, 7, 'every round shares the bill token');
  });

  it('reserveRoundNumbering ALSO cascades tokenMintedAt to every later round — the round-2+ gap this closes', async () => {
    // Before this fix: reserveRoundNumbering returned tokenNumber but never
    // tokenMintedAt, so any round after the first permanently had
    // tokenMintedAt: null (the Order pre-save hook only mints it when
    // tokenNumber is still unset, which is never true for a later round —
    // it's pre-assigned by this very function). That silently broke
    // listOrders's tokenMintedAt-based day-membership for any bill with 2+
    // rounds: only round 1 would carry the value the whole bill is judged by.
    const mintedAt = new Date('2026-08-29T18:35:00.000Z');
    const s = await TableSession.create({
      restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId(),
      checkNumber: 'ORD-0100', roundCount: 1, tokenNumber: 7, tokenMintedAt: mintedAt,
    });
    const r2 = await reserveRoundNumbering(s);
    assert.equal(r2.tokenMintedAt?.getTime(), mintedAt.getTime(), 'round 2 inherits the session\'s tokenMintedAt');

    // And after the rollover cron renumbers the session mid-bill (bumps both
    // tokenNumber and tokenMintedAt), the NEXT round reserved must pick up the
    // fresh value, not the stale one it was created with.
    const rolledMintedAt = new Date('2026-08-30T05:00:00.000Z');
    await TableSession.updateOne({ _id: s._id }, { $set: { tokenNumber: 1, tokenMintedAt: rolledMintedAt } });
    const r3 = await reserveRoundNumbering(await TableSession.findById(s._id));
    assert.equal(r3.tokenNumber, 1);
    assert.equal(r3.tokenMintedAt?.getTime(), rolledMintedAt.getTime(), 'round 3 (punched after rollover) picks up the fresh token day');
  });

  it('concurrent reservations get distinct round seqs (atomic $inc)', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId(), checkNumber: 'ORD-0100', roundCount: 1 });
    const [a, b] = await Promise.all([reserveRoundNumbering(s), reserveRoundNumbering(s)]);
    assert.notEqual(a.roundSeq, b.roundSeq);
    assert.deepEqual([a.roundSeq, b.roundSeq].sort(), [2, 3]);
  });
});
