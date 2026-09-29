import mongoose from 'mongoose';
import DailyStock, { VARIANCE_REASONS } from '../../models/v2/DailyStock.js';
import StockLog from '../../models/v2/StockLog.js';
import Ingredient from '../../models/v2/Ingredient.js';
import Restaurant from '../../models/Restaurant.js';
import { dueIngredients, ymdInTZ } from '../../services/v2/countDue.js';
import { computeVariance, requiresReason } from '../../services/v2/variance.js';
import { applyStockChange } from '../../services/v2/stockLedger.service.js';
import { assertRestaurantMatch } from './stock.controller.js';

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function bad(res, message) {
  return res.status(400).json({ error: message });
}

/**
 * `YYYY-MM-DD` → a UTC midnight Date, or null. The register is keyed by calendar date.
 *
 * `new Date('2026-02-30T00:00:00.000Z')` does NOT come back Invalid — it rolls
 * over to 2026-03-02, so a malformed date would otherwise silently resolve to a
 * DIFFERENT, valid register instead of being refused. Round-tripping the parsed
 * year/month/day back against the three numbers in the string is what catches
 * the rollover: a genuinely valid calendar date always survives it unchanged.
 */
export function parseRegisterDate(raw) {
  const s = String(raw || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, day] = s.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, day));
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== day) return null;
  return d;
}

/**
 * The outlet's own IANA zone, falling back to countDue's default only when the
 * restaurant genuinely has none set. countDue.js never reads Restaurant itself
 * — its `timeZone` param merely defaults to 'Asia/Kolkata' — so "counted today"
 * being a business-day question in the outlet's OWN calendar depends entirely
 * on this call site resolving settings.timezone and passing it through.
 */
async function timeZoneFor(restaurantId) {
  const r = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
  return r?.settings?.timezone || 'Asia/Kolkata';
}

/**
 * Ledger movement for these ingredients since the register was opened.
 *
 * `waste` and `adjustment` are deliberately in neither bucket. Waste is stock
 * leaving for a reason the operator already recorded, and an adjustment is a
 * previous count — folding either into `theoretical` would let the register
 * explain away the very discrepancies it exists to surface.
 *
 * @returns {Promise<Map<string, {purchases:number, theoretical:number}>>}
 */
async function movementSince(restaurantId, ingredientIds, since) {
  const rows = await StockLog.aggregate([
    {
      $match: {
        restaurantId: new mongoose.Types.ObjectId(String(restaurantId)),
        ingredientId: { $in: ingredientIds.map((id) => new mongoose.Types.ObjectId(String(id))) },
        createdAt: { $gte: since },
        type: { $in: ['purchase', 'production', 'consumption'] },
      },
    },
    {
      $group: {
        _id: { ingredientId: '$ingredientId', type: '$type' },
        total: { $sum: '$quantity' },
      },
    },
  ]);

  const byId = new Map();
  for (const r of rows) {
    const key = String(r._id.ingredientId);
    const acc = byId.get(key) || { purchases: 0, theoretical: 0 };
    if (r._id.type === 'consumption') acc.theoretical += Math.abs(r.total);
    else acc.purchases += r.total;
    byId.set(key, acc);
  }
  return byId;
}

/**
 * Build the response body from a register document. Shared by `getRegister`
 * and `patchRegister` — the two handlers that hand a register's current state
 * back to the client — so those two agree on one shape and the variance maths
 * has exactly one implementation. `reopenRegister` never calls this (it works
 * off a `.lean()` projection and returns a `{ ok, reversed }` summary of its
 * own), and `submitRegister` computes its own `body` up front with this same
 * function but then returns a DIFFERENT shape (`{ ok, applied, submitId,
 * amber, red }`) — not every handler's response looks like this one's.
 */
async function buildRegisterBody(restaurantId, doc, dateParam) {
  const ingredientIds = doc.entries.map((e) => e.ingredientId);
  const [names, movement, totalActive] = await Promise.all([
    Ingredient.find({ _id: { $in: ingredientIds }, restaurantId }).select('name').lean(),
    movementSince(restaurantId, ingredientIds, doc.openedAt || doc.createdAt),
    Ingredient.countDocuments({ restaurantId, isActive: true }),
  ]);
  const nameById = new Map(names.map((n) => [String(n._id), n.name]));

  const rows = doc.entries.map((e) => {
    const m = movement.get(String(e.ingredientId)) || { purchases: 0, theoretical: 0 };
    const purchases = round3(m.purchases);
    const theoretical = round3(m.theoretical);
    const v = computeVariance({ opening: e.opening, purchases, theoretical, counted: e.counted });
    return {
      ingredientId: String(e.ingredientId),
      name: nameById.get(String(e.ingredientId)) || '(deleted)',
      unit: e.unit,
      location: e.location || 'unassigned',
      opening: round3(e.opening),
      purchases,
      theoretical,
      expected: round3(e.opening + purchases - theoretical),
      counted: e.counted,
      variance: v.variance,
      variancePercent: v.variancePercent,
      band: v.band,
      varianceReason: e.varianceReason,
      varianceNote: e.varianceNote,
    };
  });

  return {
    date: dateParam,
    status: doc.status,
    rows,
    locations: [...new Set(rows.map((r) => r.location))].sort(),
    summary: {
      due: rows.length,
      total: totalActive,
      counted: rows.filter((r) => r.counted !== null && r.counted !== undefined).length,
      amber: rows.filter((r) => r.band === 'amber').length,
      red: rows.filter((r) => r.band === 'red').length,
    },
  };
}

/**
 * GET /register/:date — open the register, creating it on first call.
 *
 * `opening` is snapshotted once, at creation, and never re-read. Everything
 * that moved before the snapshot is already inside it, which is why no
 * historical stock reconstruction is needed: purchases and theoretical are
 * simply the ledger since `openedAt` — the instant captured immediately
 * below, BEFORE `dueIngredients` does its own stock read, and persisted onto
 * the document. It is deliberately not `doc.createdAt`: that timestamp is
 * only set once the later `findOneAndUpdate` actually writes the document, so
 * a change landing between the stock read and that write used to fall
 * outside both `opening` (already snapshotted, so the change is invisible to
 * it) and `theoretical` (dated before `createdAt`, so `movementSince` would
 * exclude it too) — a phantom variance for stock that was correctly
 * accounted for (Finding 5, whole-slice review).
 *
 * `:date` must also be the outlet's own current business day — Finding 6.
 * The client derives its guess from the DEVICE's clock (`todayKey()` in
 * DailyRegisterV2.jsx), which a laptop on the wrong region or an owner
 * reviewing from another timezone gets wrong; nothing bounded it, so a
 * mismatched guess would silently open a SECOND register (with today's due
 * list and today's stock) filed under the wrong calendar date. Checked only
 * on the CREATE path — an already-open register from a still-valid business
 * day stays reachable for as long as it is open, so a session that starts
 * before midnight and submits after it is not locked out mid-count.
 */
export async function getRegister(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseRegisterDate(req.params.date);
    if (!date) return bad(res, 'Date must be YYYY-MM-DD');

    const timeZone = await timeZoneFor(restaurantId);

    let doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) {
      const openedAt = new Date();

      const today = ymdInTZ(openedAt, timeZone);
      if (req.params.date !== today) {
        return bad(res, `The register can only be opened for the outlet's current business day (${today}).`);
      }

      const due = await dueIngredients(restaurantId, { now: openedAt, timeZone });
      const entries = due.map((i) => ({
        ingredientId: i._id,
        location: i.location || 'unassigned',
        unit: i.unit,
        opening: round3(i.stock),
        purchases: 0,
        theoretical: 0,
      }));

      // Two concurrent first-GETs for the same date both see `doc === null`
      // above and both reach here — two staff opening the register at once, or
      // a client that fires the fetch twice. `{restaurantId, date}` carries a
      // unique index (DailyStock.js), so a plain `.create()` would let the
      // loser's insert throw an unhandled E11000 straight to a bare 500,
      // instead of transparently handing back the register the winner just
      // opened. findOneAndUpdate + upsert closes that: it is the same
      // conditional-write shape orderStockClaim.js's first-to-ack claim uses,
      // and MongoDB (since 4.2) resolves a duplicate-key upsert race
      // server-side by retrying and returning the winner's document to the
      // loser rather than erroring, so both callers land on the SAME row.
      doc = await DailyStock.findOneAndUpdate(
        { restaurantId, date },
        { $setOnInsert: { restaurantId, date, entries, openedAt } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    }

    res.json(await buildRegisterBody(restaurantId, doc, req.params.date));
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /register/:date — save counts and reasons. Moves NO stock.
 *
 * Legacy `patchDailyStock` called the stock mutator on every save, so typing
 * "4" and then "4.2" moved stock twice and left two ledger rows behind. The
 * register is a worksheet: it touches stock exactly once, at submit.
 *
 * Do not add a stock write here. If you find yourself wanting one, the bug is
 * elsewhere.
 *
 * Concurrency: the write is one atomic `findOneAndUpdate({ _id, status:
 * 'draft' }, ...)` — the same conditional-write shape submit and reopen use
 * — instead of the read-then-`doc.save()` this used to be (Finding 2,
 * whole-slice review). A debounced save that lands in the instant
 * submitRegister claims the register used to win a plain `doc.save()`
 * unconditionally: submit reads count X, freezes X's variance and band, and
 * closes; the in-flight patch would then write count Y onto the
 * now-closed document with nothing to stop it — the invariant holds (Y is
 * just sitting in a field, no stock moved), but the closed register, which
 * exists to be "a record of what was decided", would report Y while the
 * ledger moved X. Putting `status: 'draft'` in the SAME update that writes
 * the counts closes the gap: if submit's claim lands first, this update
 * matches nothing and the patch is refused with 409, not silently applied to
 * a document that is no longer draft. The early `status === 'submitted'`
 * check below stays too — it is the common case (already closed when this
 * request arrived) and gives the friendlier 400 with the "reopen it" hint;
 * the atomic guard is what catches the race the early check cannot see.
 */
export async function patchRegister(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseRegisterDate(req.params.date);
    if (!date) return bad(res, 'Date must be YYYY-MM-DD');

    const updates = req.body?.entries;
    if (!Array.isArray(updates)) return bad(res, 'entries array required');

    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'No register open for that date' });
    if (doc.status === 'submitted') {
      return bad(res, 'This register is closed. Reopen it before editing.');
    }

    // Resolve which updates actually belong to this register BEFORE validating
    // any of them. An ingredient not on tonight's sheet is ignored, not an
    // error, so a garbage payload for a foreign/untracked ingredientId must
    // not 400 an otherwise-valid patch to the real rows — it's simply never
    // looked at.
    const matched = [];
    for (const u of updates) {
      const entry = doc.entries.find((e) => String(e.ingredientId) === String(u.ingredientId));
      if (entry) matched.push([entry, u]);
    }

    // Validate everything before writing anything, so a bad reason on the
    // fourth REAL row cannot leave the first three saved.
    for (const [, u] of matched) {
      if (u.counted !== undefined && u.counted !== null) {
        const n = Number(u.counted);
        if (!Number.isFinite(n)) return bad(res, 'Counts must be numbers');
        if (n < 0) return bad(res, 'A count cannot be negative');
      }
      if (u.varianceReason !== undefined && u.varianceReason !== null && u.varianceReason !== ''
          && !VARIANCE_REASONS.includes(u.varianceReason)) {
        return bad(res, 'Pick a reason from the list');
      }
      if (u.varianceNote !== undefined && u.varianceNote !== null && String(u.varianceNote).length > 200) {
        return bad(res, 'Note must be 200 characters or fewer');
      }
    }

    if (!matched.length) {
      // Nothing real to write — every ingredientId in the payload was
      // foreign to this register. No document changes, so there is nothing
      // for an atomic guard to race against; just echo the current state.
      return res.json({ ok: true, ...(await buildRegisterBody(restaurantId, doc, req.params.date)) });
    }

    // Build one atomic update: an `arrayFilters` entry per matched row that
    // actually has a field to set, keyed by ingredientId (unique within a
    // register's `entries`), so every row's fields land in the SAME
    // `findOneAndUpdate` call that also guards on `status: 'draft'`. A row is
    // skipped entirely (no arrayFilter, no $set path) if its update carries
    // none of counted/varianceReason/varianceNote — MongoDB itself rejects an
    // arrayFilters identifier that no $set path ever references, so an
    // all-fields-undefined row must not mint one.
    const arrayFilters = [];
    const setOps = {};
    let nextKey = 0;
    for (const [entry, u] of matched) {
      const rowSet = {};
      if (u.counted !== undefined) {
        const counted = u.counted === null ? null : round3(u.counted);
        rowSet.counted = counted;
        if (counted === null) {
          // NOT dead code, even though nothing today ever reads these three
          // fields back out of storage: buildRegisterBody always recomputes
          // variance/variancePercent/band transiently via computeVariance on
          // every read, so a stale value sitting here could never actually
          // reach a response — clearing them is not what protects a read.
          // Task 6's submit freezes the computed figures onto the entry so a
          // CLOSED register is a record of what was decided. Task 7's reopen
          // then leaves those frozen figures in place while counts go back to
          // editable, which is what can leave counted: null sitting next to a
          // stale variance/band on disk. Clearing them here is about keeping
          // the PERSISTED document self-consistent — an uncounted row should
          // not carry a band in storage — not about what any current reader
          // sees. Not reachable before Task 6 lands, which is why there is no
          // test for this branch yet.
          rowSet.variance = null;
          rowSet.variancePercent = null;
          rowSet.band = null;
        }
      }
      if (u.varianceReason !== undefined) {
        rowSet.varianceReason = u.varianceReason === '' ? null : u.varianceReason;
      }
      if (u.varianceNote !== undefined) {
        rowSet.varianceNote = u.varianceNote;
      }
      if (!Object.keys(rowSet).length) continue;

      const key = `e${nextKey++}`;
      arrayFilters.push({ [`${key}.ingredientId`]: entry.ingredientId });
      for (const [field, value] of Object.entries(rowSet)) {
        setOps[`entries.$[${key}].${field}`] = value;
      }
    }

    if (!arrayFilters.length) {
      // Every matched row's update was a no-op — none carried any of
      // counted/varianceReason/varianceNote. Nothing to write.
      return res.json({ ok: true, ...(await buildRegisterBody(restaurantId, doc, req.params.date)) });
    }

    const updated = await DailyStock.findOneAndUpdate(
      { _id: doc._id, status: 'draft' },
      { $set: setOps },
      { new: true, arrayFilters },
    );
    if (!updated) {
      return res.status(409).json({ error: 'This register was closed while you were editing. Reopen it to continue.' });
    }

    res.json({ ok: true, ...(await buildRegisterBody(restaurantId, updated, req.params.date)) });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /register/:date/submit — close the register.
 *
 * One applyStockChange for the whole register, so the ledger records a single
 * coherent close rather than a scatter of keystrokes. Each row carries a
 * freshly minted `submitId` as its referenceId, and that id is recorded on the
 * document — which is what lets reopen reverse exactly this generation. Using
 * the register's own _id instead would make a second reopen re-reverse the
 * first submission's rows.
 *
 * Concurrency: closing is claimed atomically — `findOneAndUpdate({ status:
 * 'draft' }, { $set: { status: 'submitted' }, $push: { submissions: {...} }
 * })` — AFTER the uncounted-row and reason gates but BEFORE any stock is
 * touched. Two concurrent submits against the same draft register both pass
 * the gates (neither has written anything yet), but only one claim can win;
 * the loser gets 409 before touching stock. The claim sits after the gates
 * deliberately: a submit that is going to be refused for a missing count or
 * reason must not first take the register out of draft and then hand it
 * back — that would flicker `status` for every other reader for no reason.
 *
 * Ordering of the claim, the submission record, and the stock change (Finding
 * 4, whole-slice review): the submission is pushed onto `submissions` in the
 * SAME atomic write that flips `status` to `submitted`, and BOTH happen
 * BEFORE `applyStockChange` runs. Earlier this recorded the submission
 * (`doc.submissions.push` + `doc.save()`) AFTER `applyStockChange` had
 * already succeeded — so if that later save failed for any reason, the catch
 * released `status` back to `draft`, but the ledger rows `applyStockChange`
 * had already written were left carrying a `submitId` that nothing on the
 * document named. Re-submitting minted a fresh `submitId` whose deltas were
 * all zero (stock already matched what was counted), so the real movement
 * became permanently unreachable — no `submissions` entry pointed reopen at
 * it, ever. Recording the submission FIRST closes that: by the time any
 * stock moves, the document already durably names the generation that is
 * about to move it. This does mean the two failure windows now need
 * different responses, not the same "release everything" catch as before:
 *
 *   - `applyStockChange` itself throws (nothing has moved): the claim is
 *     fully released — `status` back to `draft` AND the just-pushed
 *     `submissions` entry pulled back out — so the document ends up exactly
 *     as if this attempt had never happened, and a retry starts clean. Safe
 *     because there is nothing yet for that submission id to point at.
 *   - freezing the display figures / stamping `lastCountedAt` throws AFTER
 *     `applyStockChange` already succeeded: the claim is NOT released. Stock
 *     has genuinely moved and the submission recording that is already
 *     durable; releasing now would silently reopen the orphaning hole this
 *     reordering exists to close. The register stays correctly `submitted`,
 *     the movement stays fully discoverable via `submissions` for a manual
 *     reopen, and the error is surfaced to the caller rather than swallowed
 *     into a false "back to draft, try again".
 */
export async function submitRegister(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseRegisterDate(req.params.date);
    if (!date) return bad(res, 'Date must be YYYY-MM-DD');

    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'No register open for that date' });
    if (doc.status === 'submitted') return bad(res, 'This register is already closed');
    if (doc.status === 'missed') {
      return bad(res, `Nobody counted ${req.params.date}, and it has been closed unmarked. Count today's register instead.`);
    }

    const body = await buildRegisterBody(restaurantId, doc, req.params.date);

    const uncounted = body.rows.filter((r) => r.counted === null || r.counted === undefined);
    if (uncounted.length) {
      return bad(res, `Still to count: ${uncounted.map((r) => r.name).join(', ')}`);
    }

    // A reason is demanded only on amber and red — spec §4.1. The thresholds
    // live in variance.js; never re-implement them here.
    const needReason = body.rows.filter((r) => requiresReason(r.band) && !r.varianceReason);
    if (needReason.length) {
      return bad(res, `A reason is needed for: ${needReason.map((r) => r.name).join(', ')}`);
    }

    const submitId = new mongoose.Types.ObjectId();

    const claimed = await DailyStock.findOneAndUpdate(
      { _id: doc._id, status: 'draft' },
      {
        $set: { status: 'submitted' },
        $push: { submissions: { submitId, at: new Date(), by: req.user?.id } },
      },
      { new: true },
    );
    if (!claimed) {
      // Lost the race to another submit, or to the missed-register sweep running
      // at exactly the grace hour. Re-read rather than guess which.
      const now = await DailyStock.findById(doc._id).select('status').lean();
      return res.status(409).json({
        error: now?.status === 'missed'
          ? 'This register was closed unmarked while you were submitting it'
          : 'This register was already submitted',
      });
    }

    const changes = body.rows.map((r) => ({ ingredientId: r.ingredientId, set: r.counted }));

    let applied;
    try {
      ({ applied } = await applyStockChange(restaurantId, changes, {
        type: 'adjustment',
        referenceType: 'daily_stock',
        referenceId: submitId,
        performedBy: req.user?.id,
        note: `Daily register ${req.params.date}`,
      }));
    } catch (err) {
      // Nothing has moved yet — hand the claim all the way back, including
      // the submission record just pushed, so this looks like it never
      // happened and a retry starts from a clean draft. Conditioned on
      // `status: 'submitted'` for the same reason the claim itself is
      // conditional — this must not blindly stamp `draft` over whatever a
      // concurrent operation has done to the document since.
      await DailyStock.updateOne(
        { _id: claimed._id, status: 'submitted' },
        { $set: { status: 'draft' }, $pull: { submissions: { submitId } } },
      ).catch((releaseErr) => {
        console.error('[submitRegister] could not release the submit claim:', releaseErr.message);
      });
      throw err;
    }

    // Stock has moved and the submission is already durably recorded. From
    // here on the claim must NOT be released on failure — see the function
    // comment above.
    try {
      // Freeze the computed figures onto the document, so the closed register is
      // a record of what was decided rather than something that re-derives later.
      for (const row of body.rows) {
        const entry = claimed.entries.find((e) => String(e.ingredientId) === row.ingredientId);
        if (!entry) continue;
        entry.purchases = row.purchases;
        entry.theoretical = row.theoretical;
        entry.variance = row.variance;
        entry.variancePercent = row.variancePercent;
        entry.band = row.band;
      }
      await claimed.save();

      await Ingredient.updateMany(
        { _id: { $in: body.rows.map((r) => r.ingredientId) }, restaurantId },
        { $set: { lastCountedAt: new Date() } },
      );
    } catch (err) {
      console.error(
        '[submitRegister] stock moved and the close is recorded, but freezing the closed figures failed:',
        err.message,
      );
      throw err;
    }

    return res.json({
      ok: true,
      applied,
      submitId: String(submitId),
      amber: body.summary.amber,
      red: body.summary.red,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /register/:date/reopen — owner only.
 *
 * Reverses exactly the rows the latest unreversed submission wrote, by writing
 * their negation through applyStockChange.
 *
 * What this deliberately does NOT do, all of which legacy `reopenDailyStock`
 * does (`server/src/controllers/dailyStock.controller.js:376-387`):
 *   - it does not delete ledger rows (legacy: `StockLog.deleteMany(...)`).
 *     The ledger is append-only; a mistake is corrected by writing the
 *     opposite, never by erasing the evidence.
 *   - it does not recompute stock as the sum of the whole ledger (legacy:
 *     an aggregate `$sum` over every StockLog row for the ingredient, of any
 *     type, from any time). That is what makes the legacy version
 *     destructive wherever the invariant does not already hold, and it would
 *     remain wrong here even though the v2 invariant does hold, because it
 *     launders any drift into "correct" and destroys the evidence of it. It
 *     is observably wrong on THIS data too, deletion aside: summing every row
 *     for an ingredient after further movement has happened since the submit
 *     counts the original, un-reversed delta once and never offsets it — see
 *     test (c), which pins the correct figure against exactly that.
 *   - it does not write `stock` directly (legacy: `Ingredient.updateOne({
 *     $set: { currentStock } })`). Only applyStockChange may.
 *
 * The role check is first, before the register is even looked up, so a
 * non-owner cannot distinguish a register that exists from one that does not.
 *
 * Concurrency: the submission is claimed with an atomic `findOneAndUpdate`
 * BEFORE any stock is touched, so two simultaneous reopens cannot both
 * reverse the same submission — the loser's filter no longer matches once the
 * winner's update has landed, and it gets a 409. This is load-bearing in a
 * way verifyLedgerInvariant cannot substitute for: two reversals of the same
 * rows are each, individually, perfectly valid ledger entries, so the
 * invariant holds right through a double-reversal — it is blind to this one.
 * Only the claim prevents it. Same first-to-ack shape as getRegister's
 * creation race and orderStockClaim.claimWholeOrderRestore elsewhere in this
 * codebase. Verified by test (j): two concurrent reopens, exactly one 200 and
 * one 409, stock lands on the single-reversal figure.
 *
 * Shared-referenceId subtlety: the reversal rows are written with the SAME
 * referenceId (submission.submitId) as the rows they reverse — intentional,
 * the pair belongs to one generation. Two things keep a later reopen from
 * ever re-finding an earlier reversal:
 *   1. Every submission mints its own submitId (submitRegister), so a later
 *      generation's `StockLog.find({ referenceId })` structurally cannot
 *      return an earlier generation's rows, original or reversal — different
 *      id entirely.
 *   2. Within one generation, the claim above stamps `reversedAt` on the
 *      submission BEFORE this handler reads a single StockLog row, so the
 *      "latest submission with reversedAt: null" selector can never select
 *      an already-claimed submitId again while its claim stands.
 * The one path where a submitId IS legitimately re-queried: applyStockChange
 * throws after the claim above already succeeded. Left alone that would
 * strand the register "reopened" while the original submit's stock effect is
 * silently never undone — worse than the failure itself — so the claim is
 * handed back (reversedAt cleared, status restored) and a retry can complete
 * it, mirroring orderStockClaim's claim/release pairing. That retry is safe,
 * not a double-reversal: applyStockChange validates every row before writing
 * any of them, so the ordinary failure writes nothing and the retry finds the
 * same, still-unreversed rows it would have found the first time. (A failure
 * of the write itself, after some rows already landed, is the same narrow,
 * already-documented interrupted-write risk applyStockChange's own module
 * comment accepts — not one introduced here.) If the release update ALSO
 * fails, the claim is stranded and needs a manual repair, the same residual
 * risk releaseWholeOrderRestore's own comment accepts rather than solves.
 *
 * lastCountedAt is deliberately NOT reset here. A reversed count still means
 * someone physically counted that shelf; reopening corrects the number, not
 * the fact that a count happened.
 */
export async function reopenRegister(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (req.user?.role !== 'owner') {
      return res.status(403).json({ error: 'Only the owner can reopen a closed register' });
    }

    const date = parseRegisterDate(req.params.date);
    if (!date) return bad(res, 'Date must be YYYY-MM-DD');

    const existing = await DailyStock.findOne({ restaurantId, date })
      .select('status submissions').lean();
    if (!existing) return res.status(404).json({ error: 'No register for that date' });
    if (existing.status === 'missed') {
      return bad(res, 'Nobody counted this day, so there is nothing to reopen. Its stock was never adjusted.');
    }
    if (existing.status !== 'submitted') return bad(res, 'This register is not closed');

    const target = [...existing.submissions].reverse().find((s) => !s.reversedAt);
    if (!target) return bad(res, 'Nothing to reverse');

    // The claim: conditional on `status: 'submitted'` AND this exact
    // submission still being unreversed. A concurrent winner flips both
    // before a loser's own findOneAndUpdate is evaluated, so the loser's
    // filter simply no longer matches — no stock work has happened for
    // either caller yet.
    const claimed = await DailyStock.findOneAndUpdate(
      {
        _id: existing._id,
        status: 'submitted',
        submissions: { $elemMatch: { submitId: target.submitId, reversedAt: null } },
      },
      {
        $set: {
          'submissions.$.reversedAt': new Date(),
          'submissions.$.reversedBy': req.user?.id,
          status: 'draft',
        },
      },
      { new: true },
    );
    if (!claimed) {
      return res.status(409).json({ error: 'This register was already reopened' });
    }

    try {
      const rows = await StockLog.find({
        restaurantId,
        referenceType: 'daily_stock',
        referenceId: target.submitId,
      }).select('ingredientId quantity').lean();

      let applied = 0;
      if (rows.length) {
        ({ applied } = await applyStockChange(
          restaurantId,
          rows.map((r) => ({ ingredientId: r.ingredientId, delta: -r.quantity })),
          {
            type: 'adjustment',
            referenceType: 'daily_stock',
            referenceId: target.submitId,
            performedBy: req.user?.id,
            note: `Reopened the ${req.params.date} register`,
          },
        ));
      }

      return res.json({ ok: true, reversed: applied });
    } catch (err) {
      await DailyStock.updateOne(
        { _id: existing._id, 'submissions.submitId': target.submitId },
        {
          $set: {
            'submissions.$.reversedAt': null,
            'submissions.$.reversedBy': null,
            status: 'submitted',
          },
        },
      ).catch((releaseErr) => {
        console.error('[reopenRegister] could not release the reopen claim:', releaseErr.message);
      });
      throw err;
    }
  } catch (err) {
    next(err);
  }
}
