import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, StaffAdjustment;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  StaffAdjustment = (await import('./StaffAdjustment.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await StaffAdjustment.deleteMany({}); });

const base = (over = {}) => ({
  restaurantId: new mongoose.Types.ObjectId(),
  staffId: new mongoose.Types.ObjectId(),
  kind: 'advance',
  amount: 5000,
  paymentMode: 'cash',
  ...over,
});

describe('StaffAdjustment', () => {
  test('a manager-recorded row is pending until someone approves it', async () => {
    const doc = await StaffAdjustment.create(base());
    assert.equal(doc.approval.status, 'pending');
    assert.equal(doc.voided.isVoided, false);
    assert.equal(doc.paidAt, null);
  });

  test('rejects an unknown kind', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ kind: 'bonus' })));
  });

  // `kind` carries direction. A signed amount plus a kind is two sources of
  // truth, and eventually a -500 advance appears that nobody can interpret.
  test('rejects a negative amount — kind carries the sign, not the value', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ amount: -500 })));
  });

  test('rejects a zero amount', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ amount: 0 })));
  });

  test('rejects an unknown payment mode', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ paymentMode: 'barter' })));
  });

  test('defaults occurredAt so a row is always dated', async () => {
    const doc = await StaffAdjustment.create(base());
    assert.ok(doc.occurredAt instanceof Date);
  });

  // Both fields exist for C3, the pay run, and nothing writes them today.
  // While this collection is empty they are two schema lines; once it holds
  // real rows they are a backfill.
  describe('the shape C3 has to live in', () => {
    test('accepts a payRunId — the key that stops a recovery being applied twice', async () => {
      const payRunId = new mongoose.Types.ObjectId();
      const doc = await StaffAdjustment.create(base({ payRunId }));
      assert.equal(String(doc.payRunId), String(payRunId));
    });

    test('leaves payRunId null on a hand-entered row', async () => {
      assert.equal((await StaffAdjustment.create(base())).payRunId, null);
    });

    // Partial, not `sparse: true`: payRunId defaults to null so it is PRESENT
    // on every row, and a sparse index would index all of them.
    test('indexes only the rows a pay run actually claimed', () => {
      const idx = StaffAdjustment.schema.indexes().find(([k]) => k.payRunId === 1);
      assert.ok(idx, 'no index on payRunId');
      assert.deepEqual(idx[1].partialFilterExpression, { payRunId: { $type: 'objectId' } });
    });

    // paymentMode is required, and a pay-run recovery moves money through none
    // of cash, upi or bank. Without this the pay run has to record a falsehood.
    test("accepts 'payroll' as a payment mode", async () => {
      const doc = await StaffAdjustment.create(base({ kind: 'repayment', paymentMode: 'payroll' }));
      assert.equal(doc.paymentMode, 'payroll');
    });
  });

  describe('indexes', () => {
    const indexes = () => StaffAdjustment.schema.indexes();

    // listAdjustments reads every row for a restaurant, newest first. Expense
    // carries exactly this index for exactly that query, so its absence here
    // would read as a decision rather than an omission.
    test('the whole-restaurant listing is indexed for its own query shape', () => {
      const idx = indexes().find(([k]) =>
        k.restaurantId === 1 && k.occurredAt === -1 && k.staffId === undefined);
      assert.ok(idx, 'no index on (restaurantId, occurredAt desc)');
    });

    test('the per-person ledger keeps its own compound index', () => {
      const idx = indexes().find(([k]) =>
        k.restaurantId === 1 && k.staffId === 1 && k.occurredAt === -1);
      assert.ok(idx, 'no index on (restaurantId, staffId, occurredAt desc)');
    });

    // A single-field index whose field is already covered by a compound one
    // buys no read and costs a write on every insert.
    test('carries no single-field index on restaurantId or staffId', () => {
      const singles = indexes()
        .map(([k]) => Object.keys(k))
        .filter((keys) => keys.length === 1)
        .map(([only]) => only);
      assert.equal(singles.includes('restaurantId'), false);
      assert.equal(singles.includes('staffId'), false);
    });
  });
});
