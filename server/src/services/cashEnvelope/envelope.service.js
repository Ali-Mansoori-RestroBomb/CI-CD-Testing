import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import ShiftReport from '../../models/ShiftReport.js';
import EnvelopeDeposit from '../../models/EnvelopeDeposit.js';
import CashEnvelope from '../../models/CashEnvelope.js';

/**
 * Cash envelope: cash moved out of the drawer at close (counted − float kept) waits
 * here until it is deposited at the bank. Additions are DERIVED from closed shifts;
 * deposits are EnvelopeDeposit rows. Spec: docs/superpowers/specs/2026-10-07-cash-envelope-design.md
 *
 * Concurrency (fix round 1 — the original design kept `startedAt`/`openingBalance`/
 * a `rev` counter on `Restaurant.settings.cashEnvelope` and had createDeposit do a
 * separate "claim the rev" updateOne before `EnvelopeDeposit.create`. That had three
 * holes: (1) a third deposit could read the claimed rev in the window between the
 * claim and the create and still land, overdrawing the envelope; (2) `patchMe` sets
 * the WHOLE `settings` subdocument from an earlier read, so any unrelated settings
 * save racing a deposit/void/start could write back a stale rev/startedAt/
 * openingBalance; (3) `startEnvelope` did an `exists()` check then an unconditional
 * update, so a deposit landing in between left the start changed after a live
 * deposit. All three are fixed by moving the counter OFF Restaurant entirely into
 * `CashEnvelope`, a one-doc-per-outlet collection with a unique `restaurantId`:
 *   - `createDeposit` claims its money with a SINGLE atomic `updateOne` whose
 *     filter checks `depositedPaise <= openingBalance + additions − amount` against
 *     the LIVE document at the instant MongoDB applies the update (not a value read
 *     earlier) — so N deposits racing each see the PREVIOUS one's live effect,
 *     closing the claim→create window that hole (1) exploited. `openingBalance`/
 *     `additions` are read once up front; that's fine for `depositedPaise` (the only
 *     field being raced over with itself) and conservative for `additions` (closed
 *     shifts only ever add to it), but see `startEnvelope` below for the one case
 *     this snapshot doesn't cover.
 *   - There is no `Restaurant.settings` involvement at all any more, so hole (2) is
 *     moot — nothing outside this file ever writes `CashEnvelope`.
 *   - `startEnvelope` upserts with filter `{ restaurantId, depositedPaise: 0 }`: a
 *     restart can only succeed while NO live deposit exists (every deposit must be
 *     voided back to zero first), and the collection's unique index on
 *     `restaurantId` turns a losing concurrent attempt into a duplicate-key error
 *     this module reports as 409.
 *
 * Concurrency (fix round 2 — round 1 left one hole: `createDeposit`'s claim filter
 * only pinned `depositedPaise`, not `startedAt`/`openingBalance`. A restart is
 * allowed through WHILE `depositedPaise` is 0 (that's its own guard), so a deposit
 * that read the envelope BEFORE a restart and claims AFTER it would still match
 * `depositedPaise <= 0` against the post-restart document, using a threshold
 * computed from the pre-restart `openingBalance`/`additions`. Two concrete harms:
 * (a) overdraft — opening 1000 restarts to 0 mid-flight, an 800 deposit still
 * claims against the stale 1000-based threshold, landing the balance at -800; (b)
 * permanent drift — a deposit dated in [oldStartedAt, newStartedAt) claims and
 * bumps `depositedPaise`, but `voidDeposit` skips the decrement for any deposit
 * dated before the CURRENT `startedAt` (by design — see below), so that claim can
 * never be returned and `depositedPaise` can never reach 0 again, locking out every
 * future restart with a permanent 409. Fixed by pinning `startedAt` AND
 * `openingBalance` — the exact values read alongside `depositedPaise` — into the
 * claim filter itself: MongoDB matches all three atomically against the live
 * document, so a restart that changes either one makes the claim miss instead of
 * silently using stale numbers. On a miss, a fresh read distinguishes WHY: if
 * `startedAt`/`openingBalance` no longer match what was read, a restart raced this
 * deposit (`EnvelopeError(409, 'The envelope was just restarted — please try again')`);
 * otherwise it's genuinely insufficient funds under the unchanged start
 * (`EnvelopeError(400, 'The envelope only has ₹X')` with a freshly computed balance).
 *
 * One window remains, inherent to "claim, then create a separate audit row" rather
 * than a single multi-document transaction: if the process crashes between the
 * successful claim (`$inc depositedPaise`) and `EnvelopeDeposit.create` — not a
 * thrown JS error, which the `catch` below already reverses, but the process dying
 * outright — `depositedPaise` is left inflated with no matching deposit row. This
 * is recoverable (not corrupting): `depositedPaise` should always equal the sum of
 * live `EnvelopeDeposit` rows dated `>= startedAt`, so a reconciliation pass can
 * recompute and correct it from that ground truth; it is not attempted
 * automatically here. `voidDeposit` has the mirror-image window: it voids the row
 * first, then decrements `depositedPaise`. A thrown error there is reversed (the
 * row is un-voided so the void can be retried), but a crash between the two
 * leaves `depositedPaise` too HIGH for a row that is already voided — the same
 * reconciliation recomputes it.
 */
export class EnvelopeError extends Error { constructor(status, message) { super(message); this.status = status; } }
const P = (r) => Math.round((Number(r) || 0) * 100);
const R = (p) => Math.round(p) / 100;
const oid = (v) => {
  if (!mongoose.Types.ObjectId.isValid(String(v))) throw new EnvelopeError(400, 'Invalid id');
  return new mongoose.Types.ObjectId(String(v));
};
/** ₹300 / ₹300.01 — no trailing ".00" for whole rupees. */
const money = (paise) => {
  const amount = R(paise);
  return amount.toLocaleString('en-IN', { minimumFractionDigits: amount % 1 ? 2 : 0, maximumFractionDigits: 2 });
};
const asDate = (v, label) => {
  if (v === undefined || v === null || v === '') return undefined;
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) throw new EnvelopeError(400, `Invalid ${label} date`);
  return d;
};

export function envelopeAddition(shift) {
  if (shift?.retainedFloat == null) return 0;
  const cash = shift.paymentSummary?.cash || {};
  const base = cash.actual != null ? Number(cash.actual) : Number(cash.expected) || 0;
  return R(Math.max(0, P(base) - P(shift.retainedFloat)));
}

// The envelope's `additions` are derived from each shift's retained-float close
// (`envelopeAddition`), which is only computed when the extended daily report
// (flags.dailyReportBankOut) is on — without it there is no float-kept figure to
// sum, so the envelope reads as enabled with numbers nobody actually produced.
// Both flags are required, here and in `flag.js`'s `requireCashEnvelope`.
async function isEnabled(restaurantId) {
  const r = await Restaurant.findById(oid(restaurantId)).select('flags.cashEnvelope flags.dailyReportBankOut').lean();
  if (!r) throw new EnvelopeError(404, 'Restaurant not found');
  return r.flags?.cashEnvelope === true && r.flags?.dailyReportBankOut === true;
}

async function loadEnvelope(restaurantId) {
  const doc = await CashEnvelope.findOne({ restaurantId: oid(restaurantId) }).lean();
  return doc || { startedAt: null, openingBalance: 0, depositedPaise: 0 };
}

/** Sum of envelopeAddition() over closed shifts since `startedAt` (paise). Only grows forward in time. */
async function additionsPaise(restaurantId, startedAt) {
  if (!startedAt) return 0;
  const closes = await ShiftReport.find({
    restaurantId: oid(restaurantId), status: 'closed', closedAt: { $gte: startedAt }, retainedFloat: { $ne: null },
  }).select('retainedFloat paymentSummary.cash').lean();
  return closes.reduce((sum, c) => sum + P(envelopeAddition(c)), 0);
}

/** Re-reads the envelope and its balance from scratch. Used after a claim misses,
 *  both to report an accurate "only has ₹X" and to detect WHETHER the miss was a
 *  concurrent restart (see fix round 2 comment above) rather than simple shortage. */
async function freshEnvelopeAndBalance(restaurantId) {
  const env = await loadEnvelope(restaurantId);
  if (!env.startedAt) return { env, balancePaise: 0 };
  const added = await additionsPaise(restaurantId, env.startedAt);
  return { env, balancePaise: P(env.openingBalance) + added - (env.depositedPaise || 0) };
}

export async function getEnvelope(restaurantId, { from, to } = {}) {
  const fromD = asDate(from, 'from');
  const toD = asDate(to, 'to');
  const enabled = await isEnabled(restaurantId);
  const rid = oid(restaurantId);
  const env = await loadEnvelope(restaurantId);
  const lo = fromD || new Date(Date.now() - 30 * 86400e3);
  const hi = toD || new Date(Date.now() + 60e3);
  const startLo = env.startedAt && new Date(env.startedAt) > lo ? new Date(env.startedAt) : lo;
  const [closes, deposits, added] = await Promise.all([
    env.startedAt ? ShiftReport.find({ restaurantId: rid, status: 'closed', retainedFloat: { $ne: null }, closedAt: { $gte: startLo, $lt: hi } })
      .select('closedAt retainedFloat paymentSummary.cash').sort({ closedAt: -1 }).lean() : [],
    EnvelopeDeposit.find({ restaurantId: rid, depositedAt: { $gte: lo, $lt: hi } }).sort({ depositedAt: -1 }).lean(),
    additionsPaise(restaurantId, env.startedAt),
  ]);
  const bal = env.startedAt ? P(env.openingBalance) + added - (env.depositedPaise || 0) : 0;
  return {
    enabled,
    started: !!env.startedAt,
    startedAt: env.startedAt || null,
    openingBalance: env.openingBalance || 0,
    balance: R(bal),
    additions: closes.map((c) => ({ shiftId: String(c._id), closedAt: c.closedAt, amount: envelopeAddition(c) })).filter((a) => a.amount > 0),
    deposits: deposits.map((d) => ({
      id: String(d._id), amount: d.amount, depositedAt: d.depositedAt, note: d.note, receiptUrl: d.receiptUrl,
      recordedBy: d.recordedBy?.name || '', voided: !!d.voided?.isVoided,
    })),
  };
}

export async function startEnvelope(restaurantId, { openingBalance, startedAt } = {}) {
  const amt = Number(openingBalance);
  if (!Number.isFinite(amt) || amt < 0 || amt > 10_000_000) throw new EnvelopeError(400, 'Enter how much is in the envelope now');
  const rid = oid(restaurantId);
  const at = startedAt ? asDate(startedAt, 'start') : new Date();
  if (at.getTime() > Date.now() + 5 * 60e3) throw new EnvelopeError(400, 'Start date cannot be in the future');
  try {
    await CashEnvelope.updateOne(
      { restaurantId: rid, depositedPaise: 0 },
      { $set: { startedAt: at, openingBalance: R(P(amt)) }, $setOnInsert: { restaurantId: rid } },
      { upsert: true },
    );
  } catch (err) {
    if (err?.code === 11000) {
      // The upsert inserted because the `depositedPaise: 0` filter missed, and the
      // unique restaurantId index refused the insert. Two different causes: a live
      // deposit exists (the real "locked" case), or a concurrent FIRST start
      // inserted the doc a moment ago (depositedPaise still 0). Re-read to tell them
      // apart so the second owner isn't told about deposits that don't exist.
      const now = await loadEnvelope(restaurantId);
      if (!(now.depositedPaise > 0)) {
        throw new EnvelopeError(409, 'The envelope was just started — please refresh');
      }
      throw new EnvelopeError(409, 'The envelope already has deposits — its starting amount can no longer change');
    }
    throw err;
  }
  const env = await loadEnvelope(restaurantId);
  return { startedAt: env.startedAt, openingBalance: env.openingBalance };
}

export async function createDeposit(restaurantId, { amount, depositedAt, note, receiptUrl, recordedBy } = {}) {
  const amt = R(P(amount));
  if (!(amt > 0)) throw new EnvelopeError(400, 'Amount must be greater than 0');
  const at = depositedAt ? asDate(depositedAt, 'deposit') : new Date();
  if (at.getTime() > Date.now() + 5 * 60e3) throw new EnvelopeError(400, 'Date cannot be in the future');
  const rid = oid(restaurantId);
  const env = await loadEnvelope(restaurantId);
  if (!env.startedAt) throw new EnvelopeError(400, 'Start the envelope first');
  if (at < new Date(env.startedAt)) throw new EnvelopeError(400, 'Date is before the envelope was started');

  const amtP = P(amt);
  const openingP = P(env.openingBalance);
  const addP = await additionsPaise(restaurantId, env.startedAt);
  // Live claim: `depositedPaise` on the RHS of this filter is read by MongoDB at
  // the instant it applies the update, atomically with the $inc below — so two
  // (or three, or N) deposits racing each see the PREVIOUS one's already-landed
  // effect, not a value snapshotted before either ran. That's what closes the
  // claim→create window the old rev scheme left open.
  //
  // Fix round 2: `startedAt`/`openingBalance` are ALSO pinned to the exact
  // values just read, not only `depositedPaise`. Without this, a restart that
  // slips in between this read and the claim (allowed while depositedPaise is
  // 0) would still let the claim match — using a threshold computed from the
  // PRE-restart openingBalance/additions against the POST-restart document,
  // which can overdraft the new envelope and permanently strands depositedPaise
  // above zero (see the module comment above). Pinning both means ANY restart
  // racing this deposit makes the whole filter miss, atomically, every time.
  const claim = await CashEnvelope.updateOne(
    {
      restaurantId: rid, startedAt: env.startedAt, openingBalance: env.openingBalance,
      depositedPaise: { $lte: openingP + addP - amtP },
    },
    { $inc: { depositedPaise: amtP } },
  );
  if (claim.modifiedCount !== 1) {
    const { env: fresh, balancePaise: freshP } = await freshEnvelopeAndBalance(restaurantId);
    const restarted = !fresh.startedAt
      || new Date(fresh.startedAt).getTime() !== new Date(env.startedAt).getTime()
      || Number(fresh.openingBalance) !== Number(env.openingBalance);
    if (restarted) {
      throw new EnvelopeError(409, 'The envelope was just restarted — please try again');
    }
    throw new EnvelopeError(400, `The envelope only has ₹${money(freshP)}`);
  }
  try {
    const doc = await EnvelopeDeposit.create({
      restaurantId: rid, amount: amt, depositedAt: at,
      note: String(note || '').slice(0, 500), receiptUrl: String(receiptUrl || ''), recordedBy: recordedBy || {},
    });
    return doc.toObject();
  } catch (err) {
    // The claim succeeded but the audit row didn't (validation error, write
    // error, ...) — give the claimed money back rather than leaving it stuck
    // against a deposit that doesn't exist. If the PROCESS itself dies here
    // (rather than this catch running), depositedPaise stays inflated with no
    // matching row — recoverable, not corrupting: depositedPaise should always
    // equal the sum of live EnvelopeDeposit rows dated >= startedAt, so a
    // reconciliation pass can recompute it from that ground truth. Not
    // attempted automatically here.
    await CashEnvelope.updateOne({ restaurantId: rid }, { $inc: { depositedPaise: -amtP } });
    throw err;
  }
}

export async function voidDeposit(restaurantId, id, { by, byName, reason } = {}) {
  const rid = oid(restaurantId);
  const doc = await EnvelopeDeposit.findOneAndUpdate(
    { _id: oid(id), restaurantId: rid, 'voided.isVoided': { $ne: true } },
    { $set: { voided: { isVoided: true, by: by || null, byName: byName || '', at: new Date(), reason: String(reason || '').slice(0, 500) } } },
    { new: true },
  ).lean();
  if (!doc) throw new EnvelopeError(404, 'Deposit not found or already voided');
  try {
    const env = await loadEnvelope(restaurantId);
    // A deposit dated before the envelope's CURRENT startedAt belongs to a cycle
    // that has since been reset (a restart only ever succeeds once every live
    // deposit has already been voided back to zero) — it was never counted in
    // the current depositedPaise total, so voiding it again must not touch it.
    if (env.startedAt && new Date(doc.depositedAt) >= new Date(env.startedAt)) {
      await CashEnvelope.updateOne({ restaurantId: rid }, { $inc: { depositedPaise: -P(doc.amount) } });
    }
  } catch (err) {
    // The row is already voided but its money was not given back. Leaving it that
    // way strands depositedPaise for good: the row can't be voided again (it is
    // already voided), so nothing would ever return the amount. Un-void the row
    // (only if it is still the void WE wrote) so the owner can simply retry.
    await EnvelopeDeposit.updateOne(
      { _id: doc._id, restaurantId: rid, 'voided.isVoided': true, 'voided.at': doc.voided.at },
      { $set: { voided: { isVoided: false, by: null, byName: '', at: null, reason: '' } } },
    ).catch(() => {});
    console.error('[cashEnvelope] void decrement failed, deposit un-voided:', err?.message || err);
    throw new EnvelopeError(503, 'Could not void — please try again');
  }
  return doc;
}

/** Live deposits in [from, to) — for cash position / daily report. Not flag-gated (money already moved). */
export async function envelopeDepositsTotal(restaurantId, { from, to, inclusiveEnd = false } = {}) {
  const fromD = asDate(from, 'from');
  const toD = asDate(to, 'to');
  const match = { restaurantId: oid(restaurantId), 'voided.isVoided': { $ne: true } };
  if (fromD || toD) { match.depositedAt = {}; if (fromD) match.depositedAt.$gte = fromD; if (toD) match.depositedAt[inclusiveEnd ? '$lte' : '$lt'] = toD; }
  const [a] = await EnvelopeDeposit.aggregate([{ $match: match }, { $group: { _id: null, t: { $sum: '$amount' } } }]);
  return R(P(a?.t || 0));
}
