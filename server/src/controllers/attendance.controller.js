import DailyAttendance, { ATTENDANCE_STATUSES, LEAVE_TYPES } from '../models/DailyAttendance.js';
import { buildPrefillEntries, liveEmployments, createRegister, loadApprovedLeave } from '../services/attendancePrefill.service.js';
import { businessDateIST } from '../services/drawerClose.service.js';
import PayRun from '../models/PayRun.js';
import { periodLabel } from '../services/payrollPeriod.service.js';
import { resolveStaffNames } from '../services/staffDisplayName.service.js';

/**
 * Entries as the page shows them: each carries the person's display `name`
 * and `former: true` when their Staff login has since been deleted. Response
 * only — nothing is written. The page used to join names through the People
 * list alone, which only iterates existing Staff docs, so a row kept for a
 * removed person (a locked day, or today's draft — additive-only) rendered
 * with a generic placeholder instead of who it was (BUG-023).
 */
async function withNames(restaurantId, entries) {
  const list = entries || [];
  const names = await resolveStaffNames(restaurantId, list.map((e) => e.staffId));
  return list.map((e) => {
    const plain = typeof e?.toObject === 'function' ? e.toObject() : e;
    const n = names.get(String(plain.staffId)) || { name: '', former: false };
    return { ...plain, name: n.name, former: n.former };
  });
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** 'YYYY-MM-DD' -> UTC-midnight marker, or null when unparseable. */
export function parseDateParam(raw) {
  if (!YMD.test(String(raw || ''))) return null;
  const [y, m, d] = String(raw).split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  return Number.isNaN(at.getTime()) ? null : at;
}

/** Guard against a caller reaching another restaurant's data. */
function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/** The same register, built but NOT saved — the caller decides whether it
 *  earns persistence. `patchDay` uses this so a write that changes nothing
 *  cannot open a register. */
async function buildRegister(restaurantId, date, live) {
  return new DailyAttendance({ restaurantId, date, entries: buildPrefillEntries(live, date, await loadApprovedLeave(restaurantId, date)) });
}

/**
 * A GET may only auto-create (persist) the register for today's business
 * date or the one immediately before it — the legitimate "manager backfills
 * yesterday" case. Anything older must not be fabricated by a mere read; see
 * loadOrCreate below.
 */
function isAutoCreateWindow(date) {
  const today = new Date(businessDateIST(new Date()));
  const yesterday = new Date(today.getTime() - 86400000);
  return date.getTime() === today.getTime() || date.getTime() === yesterday.getTime();
}

/**
 * Load the day, creating it prefilled if it does not exist AND the date is
 * within the auto-create window (today or yesterday). For anything older,
 * the same prefill is computed and returned but never persisted — a GET must
 * never fabricate permanent attendance for a day nobody has touched. The
 * first PATCH (see patchDay) is what actually opens such a register.
 *
 * A DRAFT that already exists in the database is reconciled against the
 * current team on every read — people who gained an employment record since
 * appear. ADDITIVE ONLY: people deactivated since do NOT drop off (see the
 * comment below) — a day already open never loses a row.
 * A LOCKED day is never reconciled: its rows are history and payroll may
 * already have read them.
 */
async function loadOrCreate(restaurantId, date) {
  const { employments, activeStaff, live } = await liveEmployments(restaurantId);

  let doc = await DailyAttendance.findOne({ restaurantId, date });

  if (!doc) {
    if (isAutoCreateWindow(date)) {
      doc = await createRegister(restaurantId, date, live);
    } else {
      // Ephemeral — same shape a persisted draft would have, but nothing is
      // written. The client cannot tell the difference from the response.
      doc = { status: 'draft', lockedAt: null, entries: buildPrefillEntries(live, date, await loadApprovedLeave(restaurantId, date)) };
    }
  } else if (doc.status === 'draft') {
    // ADDITIVE ONLY. Someone deactivated at 15:00 who was marked present at
    // 09:00 genuinely worked that morning and is owed for it — dropping their
    // row would erase a real day's attendance and silently underpay them.
    // Rows only ever appear; they never disappear from a day already open.
    const have = new Set(doc.entries.map((e) => String(e.staffId)));
    const added = buildPrefillEntries(live, date, await loadApprovedLeave(restaurantId, date)).filter((e) => !have.has(String(e.staffId)));
    if (added.length) {
      doc.entries.push(...added);
      await doc.save();
    }
  }

  const withRecord = new Set(employments.map((e) => String(e.staffId)));
  const needsSetup = activeStaff
    .filter((s) => !withRecord.has(String(s._id)))
    .map((s) => ({ staffId: s._id, name: s.name || '' }));

  return { doc, needsSetup };
}

export async function getDay(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseDateParam(req.params.date);
    if (!date) return res.status(400).json({ error: 'Date must be YYYY-MM-DD' });

    // Attendance records what happened. What is planned belongs to the roster
    // project, so a date that has not arrived yet is rejected outright.
    const today = businessDateIST(new Date());
    if (date.getTime() > new Date(today).getTime()) {
      return res.status(400).json({ error: 'Cannot open attendance for a future date' });
    }

    const { doc, needsSetup } = await loadOrCreate(restaurantId, date);
    return res.json({
      date: req.params.date,
      status: doc.status,
      lockedAt: doc.lockedAt,
      entries: await withNames(restaurantId, doc.entries),
      needsSetup,
    });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const EDITABLE = ['status', 'leaveType', 'leavePaid', 'inTime', 'outTime', 'shiftCount', 'note'];

/**
 * Sparse edit of a draft day.
 *
 * Only the fields named in the payload change — a manager marking someone
 * absent must not blank the in-time the prefill put there.
 */
export async function patchDay(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseDateParam(req.params.date);
    if (!date) return res.status(400).json({ error: 'Date must be YYYY-MM-DD' });

    // Same rule as getDay: what is planned belongs to the roster project, not
    // attendance. Matters here now that a PATCH can create a register itself.
    const today = businessDateIST(new Date());
    if (date.getTime() > new Date(today).getTime()) {
      return res.status(400).json({ error: 'Cannot open attendance for a future date' });
    }

    let doc = await DailyAttendance.findOne({ restaurantId, date });
    // Whether THIS request is what opens the register. A GET refuses to
    // persist one for an old date so a read cannot fabricate payroll input; a
    // write that changes nothing is the same fabrication behind a different
    // verb, so an unsaved register is only committed once a row really moves.
    const opening = !doc;
    if (opening) {
      const { live } = await liveEmployments(restaurantId);
      doc = await buildRegister(restaurantId, date, live);
    }

    // A silent no-op would let the caller believe an edit landed.
    if (doc.status === 'locked') {
      return res.status(409).json({ error: 'This day is locked. Ask the owner to re-open it.' });
    }

    const incoming = Array.isArray(req.body?.entries) ? req.body.entries : [];
    let changed = false; // gates the audit row below — a no-op must not fabricate history
    for (const patch of incoming) {
      for (const key of ['inTime', 'outTime']) {
        if (patch[key] != null && !HHMM.test(patch[key])) {
          return res.status(400).json({ error: `${key} must be HH:mm` });
        }
      }
      if (patch.shiftCount != null && (!Number.isFinite(patch.shiftCount) || patch.shiftCount < 0)) {
        return res.status(400).json({ error: 'shiftCount must be a number 0 or more' });
      }
      // status is required + non-nullable on the schema — an explicit null must
      // be rejected here, not left to fall through to a 500 from doc.save().
      if (Object.hasOwn(patch, 'status') && !ATTENDANCE_STATUSES.includes(patch.status)) {
        return res.status(400).json({ error: `status must be one of ${ATTENDANCE_STATUSES.join(', ')}` });
      }
      // leaveType, unlike status, is nullable on the schema — null is a legitimate value.
      if (patch.leaveType != null && !LEAVE_TYPES.includes(patch.leaveType)) {
        return res.status(400).json({ error: `leaveType must be one of ${LEAVE_TYPES.join(', ')}` });
      }
      const row = doc.entries.find((e) => String(e.staffId) === String(patch.staffId));
      if (!row) continue; // not on this register — ignore rather than invent a row
      for (const key of EDITABLE) {
        if (Object.hasOwn(patch, key)) {
          row[key] = patch[key];
          changed = true;
        }
      }

      // A leave classification on a row that is no longer leave is stale data
      // heading for payroll — `{ status: 'present', leaveType: 'casual' }` is
      // a row that reads two ways. The invariant lives here rather than in the
      // client so it holds for every writer, including project B's
      // self-marking.
      if (row.status !== 'leave' && (row.leaveType != null || row.leavePaid != null)) {
        row.leaveType = null;
        row.leavePaid = null;
        changed = true;
      }
    }

    // Attribution is the only defence against backdating fraud (see the model
    // comment on editHistory) — a no-op patch (empty entries, or every entry
    // referencing a staffId not on this register) must not fabricate a row.
    if (changed && doc.lockedAt) {
      doc.editHistory.push({
        at: new Date(), by: req.user?.id ?? null,
        byName: req.user?.name || '', action: 'edit-after-reopen',
      });
    }

    // An opening request that moved nothing is not an edit — returning the
    // prefill unsaved matches exactly what a GET does for a date this old.
    if (!(opening && !changed)) {
      await doc.save();
    }
    return res.json({ date: req.params.date, status: doc.status, entries: await withNames(restaurantId, doc.entries) });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

/**
 * Owner-only. The person who marks attendance must not be able to rewrite it
 * afterwards — that is the whole point of locking.
 *
 * NOTE for project C: re-opening a day inside a period that has already been
 * paid must be blocked or must force a recompute. This is where that lands.
 */
export async function reopenDay(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    // Route gate (`requireOwner`) is the first layer; this is the second, matching
    // reopenDailyStock (dailyStock.controller.js) — a controller-level check for the
    // same owner-only write, in case the route ever changes under it.
    if (req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only the owner can re-open a locked day' });
    }
    const date = parseDateParam(req.params.date);
    if (!date) return res.status(400).json({ error: 'Date must be YYYY-MM-DD' });

    const doc = await DailyAttendance.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'No register for this date' });
    if (doc.status !== 'locked') return res.status(400).json({ error: 'This day is not locked' });

    /**
     * A locked day inside an approved or paid pay run cannot be re-opened.
     *
     * The run has frozen this day's figures — and if it is paid, the money has
     * left. Re-marking the register afterwards leaves it disagreeing with a
     * payslip somebody has been handed, silently. Corrections ride the NEXT
     * period as an explicit pay adjustment, which is the same argument C1
     * makes for never deleting a ledger row: the wrong number was paid, and
     * the record should say so rather than quietly stop being wrong.
     *
     * A DRAFT run imposes nothing. That window is exactly when corrections are
     * cheap — the draft is recomputed from whatever the register says next.
     */
    const run = await PayRun.findOne({
      restaurantId,
      'period.year': date.getUTCFullYear(),
      'period.month': date.getUTCMonth() + 1,
      status: { $in: ['approved', 'paid'] },
    }).select('status period').lean();
    if (run) {
      return res.status(409).json({
        error: `${periodLabel(run.period)} payroll is already ${run.status}, so this day cannot be re-opened. Record the correction as a pay adjustment in the next period.`,
        payRun: { status: run.status, period: run.period },
      });
    }

    doc.status = 'draft';
    doc.editHistory.push({
      at: new Date(), by: req.user?.id ?? null,
      byName: req.user?.name || '', action: 'reopen',
    });
    await doc.save();
    return res.json({ date: req.params.date, status: doc.status, entries: await withNames(restaurantId, doc.entries) });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

const MAX_RANGE_DAYS = 92;
const toYmd = (d) => new Date(d).toISOString().slice(0, 10);

/**
 * The month view: people down the side, dates across the top, drawn client-side
 * from this. Project C reads the same range to calculate a payroll period.
 */
export async function monthGrid(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const from = parseDateParam(req.query?.from);
    const to = parseDateParam(req.query?.to);
    if (!from || !to) return res.status(400).json({ error: 'from and to must be YYYY-MM-DD' });
    if (to < from) return res.status(400).json({ error: 'to must not be before from' });

    const span = Math.round((to - from) / 86400000) + 1;
    if (span > MAX_RANGE_DAYS) {
      return res.status(400).json({ error: `Range must be ${MAX_RANGE_DAYS} days or fewer` });
    }

    const docs = await DailyAttendance.find({ restaurantId, date: { $gte: from, $lte: to } })
      .sort({ date: 1 })
      .lean();

    return res.json({
      from: req.query.from,
      to: req.query.to,
      days: docs.map((d) => ({ date: toYmd(d.date), status: d.status, entries: d.entries })),
    });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
