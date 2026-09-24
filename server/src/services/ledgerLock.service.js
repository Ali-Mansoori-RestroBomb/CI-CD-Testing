import crypto from 'node:crypto';
import LedgerLock from '../models/LedgerLock.js';

/**
 * Serialising the pay-ledger write path, per person.
 *
 * `computeBalances` derives what someone owes from their WHOLE history, so
 * every write that depends on a balance is a read-verify-write: read the
 * ledger, check the invariant (a repayment may not exceed the outstanding
 * advance), then write. Two of those interleaved both pass the check and both
 * land — which is exactly how a person ends up over-recovered, and how a pay
 * run recovers money that a human approved a repayment for a moment earlier.
 *
 * Why a lease and not a transaction: nothing in this codebase uses one, and a
 * transaction needs a replica set — `.env.example` points at a standalone
 * `mongodb://localhost:27017`, and the test suite runs on a standalone
 * `MongoMemoryServer`. A transaction would also not be sufficient on its own:
 * under snapshot isolation two approvals touching two different rows are a
 * write skew, not a write conflict, so both commit unless they are forced
 * through a shared document anyway.
 *
 * Why not a stored balance guarded by a conditional update: that is a number
 * that can drift from the history it claims to summarise, and the first time
 * the two disagree nobody can tell which is right. The C1 design rests on the
 * balance being derived; this keeps it derived.
 *
 * The honest limit: this is a lease, not a fenced lock. If a body outlives its
 * TTL, a second one can start, and the two are back to the interleaving above
 * — the bounded, money-conserving `overRecovered` outcome that exists today.
 * It never makes anything worse than the status quo, and the write itself is
 * additionally a compare-and-set, so the common case is closed twice over.
 */

const DEFAULTS = {
  /** Comfortably longer than the two queries a guarded write performs. */
  ttlMs: 10_000,
  retries: 40,
  retryDelayMs: 25,
};

export class LedgerBusyError extends Error {
  constructor(key) {
    super("Another change to this person's ledger is in progress. Please retry.");
    this.name = 'LedgerBusyError';
    /** A conflict, not a server fault: the caller is being asked to retry a
     *  write that is momentarily unsafe. */
    this.status = 409;
    this.key = key;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One atomic attempt. Returns the holder token, or null if someone holds it.
 *
 * The filter matches only a lease that has lapsed, so when one is live the
 * update matches nothing and the upsert falls through to an insert — which
 * the unique index on `key` refuses. That duplicate-key error IS the
 * contention signal; there is no separate read to race against.
 */
async function acquireOnce(key, ttlMs) {
  const now = new Date();
  const holder = crypto.randomUUID();
  try {
    await LedgerLock.findOneAndUpdate(
      { key, expiresAt: { $lte: now } },
      { $set: { holder, acquiredAt: now, expiresAt: new Date(now.getTime() + ttlMs) } },
      { upsert: true, new: true }
    );
    return holder;
  } catch (err) {
    if (err?.code === 11000) return null;
    throw err;
  }
}

/**
 * @param {string} restaurantId
 * @param {string} staffId
 * @param {() => Promise<T>} fn read-verify-write over this person's ledger
 * @param {{ ttlMs?: number, retries?: number, retryDelayMs?: number }} [opts]
 * @returns {Promise<T>} whatever `fn` returned
 * @throws {LedgerBusyError} status 409, once the retry budget is spent
 * @template T
 */
export async function withLedgerLock(restaurantId, staffId, fn, opts = {}) {
  const { ttlMs, retries, retryDelayMs } = { ...DEFAULTS, ...opts };
  const key = `${restaurantId}:${staffId}`;

  let holder = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    holder = await acquireOnce(key, ttlMs);
    if (holder) break;
    if (attempt < retries) await sleep(retryDelayMs);
  }
  if (!holder) throw new LedgerBusyError(key);

  try {
    return await fn();
  } finally {
    // Scoped to this holder: if the lease lapsed and someone else took it,
    // this deletes nothing rather than freeing a lock we no longer own.
    // A failure here is survivable — the lease expires on its own — and must
    // not mask the body's own error.
    await LedgerLock.deleteOne({ key, holder }).catch(() => {});
  }
}
