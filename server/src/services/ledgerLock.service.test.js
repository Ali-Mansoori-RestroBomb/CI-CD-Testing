import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, LedgerLock, lock, rid, staffId, otherStaffId;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Deterministic: plenty of retries, short gap, so contention resolves by
 *  waiting rather than by luck. */
const patient = { retries: 40, retryDelayMs: 10 };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  LedgerLock = (await import('../models/LedgerLock.js')).default;
  lock = await import('./ledgerLock.service.js');
  // The whole mechanism rests on the unique index on `key`; without it built,
  // two acquisitions both insert and the tests below pass for the wrong reason.
  await LedgerLock.init();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await LedgerLock.deleteMany({});
  rid = new mongoose.Types.ObjectId().toString();
  staffId = new mongoose.Types.ObjectId().toString();
  otherStaffId = new mongoose.Types.ObjectId().toString();
});

describe('withLedgerLock', () => {
  test('runs the body and returns its value', async () => {
    const out = await lock.withLedgerLock(rid, staffId, async () => 'done');
    assert.equal(out, 'done');
  });

  test('releases the lease when the body succeeds', async () => {
    await lock.withLedgerLock(rid, staffId, async () => 'done');
    assert.equal(await LedgerLock.countDocuments({}), 0);
  });

  test('releases the lease when the body throws', async () => {
    await assert.rejects(
      lock.withLedgerLock(rid, staffId, async () => { throw new Error('boom'); }),
      /boom/
    );
    assert.equal(await LedgerLock.countDocuments({}), 0, 'a failed body must not strand the lease');
  });

  // The reason this service exists. Two bodies for the SAME person must never
  // be in flight at once -- that overlap is the read-then-write window in
  // which two repayment approvals both pass the balance check.
  test('two bodies for the same person never overlap', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const body = async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await sleep(30);
      inFlight -= 1;
    };

    await Promise.all([
      lock.withLedgerLock(rid, staffId, body, patient),
      lock.withLedgerLock(rid, staffId, body, patient),
    ]);

    assert.equal(maxInFlight, 1, 'the two bodies ran concurrently -- the lease did not hold');
  });

  test('two different people do not block each other', async () => {
    let concurrent = 0;
    let maxConcurrent = 0;
    const body = async () => {
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await sleep(30);
      concurrent -= 1;
    };

    await Promise.all([
      lock.withLedgerLock(rid, staffId, body, { retries: 0 }),
      lock.withLedgerLock(rid, otherStaffId, body, { retries: 0 }),
    ]);

    assert.equal(maxConcurrent, 2, 'the lock key is not per person');
  });

  test('the same staff id under a different restaurant does not block', async () => {
    const otherRid = new mongoose.Types.ObjectId().toString();
    await lock.withLedgerLock(rid, staffId, async () => {
      await lock.withLedgerLock(otherRid, staffId, async () => 'inner', { retries: 0 });
    });
  });

  // Exhausting the retry budget is a 409, not a 500: the caller is being asked
  // to retry a write that is momentarily unsafe, which is a conflict.
  test('gives up with a 409 once the retry budget is spent', async () => {
    await assert.rejects(
      lock.withLedgerLock(rid, staffId, async () => {
        // Same key, from inside the lease. Cannot ever be granted.
        await lock.withLedgerLock(rid, staffId, async () => 'unreachable', { retries: 0 });
      }),
      (err) => {
        assert.equal(err.status, 409);
        assert.match(err.message, /in progress/i);
        return true;
      }
    );
  });

  test('an expired lease is taken over rather than waited on', async () => {
    await LedgerLock.create({
      key: `${rid}:${staffId}`,
      holder: 'a-process-that-died',
      acquiredAt: new Date(Date.now() - 60000),
      expiresAt: new Date(Date.now() - 30000),
    });

    const out = await lock.withLedgerLock(rid, staffId, async () => 'taken over', { retries: 0 });
    assert.equal(out, 'taken over');
  });

  // Releasing is scoped to the holder. Otherwise a body that overran its TTL
  // would, on finishing, delete the lease its SUCCESSOR is holding.
  test('an overrun body does not release the successor lease', async () => {
    const slow = lock.withLedgerLock(rid, staffId, async () => {
      await sleep(120);
    }, { ttlMs: 20, retries: 0 });

    await sleep(60);
    await LedgerLock.updateOne({ key: `${rid}:${staffId}` }, { $set: { holder: 'successor' } });
    await slow;

    const held = await LedgerLock.findOne({ key: `${rid}:${staffId}` }).lean();
    assert.ok(held, "the successor's lease was deleted by the lapsed holder");
    assert.equal(held.holder, 'successor');
  });
});
