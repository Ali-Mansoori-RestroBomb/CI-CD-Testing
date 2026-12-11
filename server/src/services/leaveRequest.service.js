import mongoose from 'mongoose';
import LeaveRequest from '../models/LeaveRequest.js';
import DailyAttendance, { LEAVE_TYPES } from '../models/DailyAttendance.js';
import AttendanceMark from '../models/AttendanceMark.js';
import StaffEmployment from '../models/StaffEmployment.js';
import Staff from '../models/Staff.js';
import { businessDateIST } from './drawerClose.service.js';
import { buildPrefillEntries } from './attendancePrefill.service.js';
import { fail, oid, assertDecidable } from './staffRequestCommon.js';
import { notifyNewRequest, notifyDecision } from './staffRequestNotify.service.js';

export const MAX_SPAN_DAYS = 31;
export const MAX_DAYS_BACK = 7;
const DAY_MS = 86400000;

const toMs = (ymd) => Date.parse(`${ymd}T00:00:00.000Z`);
const markerOf = (ymd) => new Date(toMs(ymd));

/** A real calendar date: the format check alone lets 2026-02-30 through. */
function isRealYmd(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const ms = toMs(v);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === v;
}

/** Every business date in the inclusive range, ascending. */
export function datesInRange(fromYmd, toYmd) {
  const out = [];
  for (let ms = toMs(fromYmd); ms <= toMs(toYmd); ms += DAY_MS) out.push(new Date(ms).toISOString().slice(0, 10));
  return out;
}

export async function createLeaveRequest({ restaurantId, staffId, fromYmd, toYmd, leaveType, reason, now = new Date() }) {
  if (!isRealYmd(fromYmd) || !isRealYmd(toYmd)) throw fail(400, 'Pick real dates');
  if (fromYmd > toYmd) throw fail(400, 'The last day cannot be before the first day');
  if ((toMs(toYmd) - toMs(fromYmd)) / DAY_MS + 1 > MAX_SPAN_DAYS) throw fail(400, `Leave can cover at most ${MAX_SPAN_DAYS} days at a time`);
  const earliest = new Date(toMs(businessDateIST(now)) - MAX_DAYS_BACK * DAY_MS).toISOString().slice(0, 10);
  if (fromYmd < earliest) throw fail(400, `Leave cannot start more than ${MAX_DAYS_BACK} days ago`);
  if (!LEAVE_TYPES.includes(leaveType)) throw fail(400, 'Pick a leave type');
  const text = String(reason ?? '').trim();
  if (text.length > 300) throw fail(400, 'Keep the reason under 300 characters');

  const clash = await LeaveRequest.exists({
    restaurantId, staffId, status: { $in: ['pending', 'approved'] },
    fromYmd: { $lte: toYmd }, toYmd: { $gte: fromYmd },
  });
  if (clash) throw fail(409, 'You already asked for leave on these dates');
  const created = await LeaveRequest.create({ restaurantId, staffId, fromYmd, toYmd, leaveType, reason: text });
  await notifyNewRequest({
    restaurantId, staffId, kind: 'leave', requestId: created._id,
    summary: fromYmd === toYmd ? `leave on ${fromYmd}` : `leave ${fromYmd} to ${toYmd}`,
  });
  return created;
}

export const listMine = (restaurantId, staffId) =>
  LeaveRequest.find({ restaurantId, staffId }).sort({ createdAt: -1 }).limit(100).lean();

/** Pending only, and only the owner's own: anything else is a miss or a 409. */
export async function cancelMine({ restaurantId, staffId, requestId }) {
  if (!mongoose.isValidObjectId(requestId)) throw fail(404, 'Not found');
  const done = await LeaveRequest.findOneAndUpdate(
    { _id: requestId, restaurantId, staffId, status: 'pending' },
    { $set: { status: 'cancelled' } }, { new: true },
  ).lean();
  if (done) return done;
  if (await LeaveRequest.exists({ _id: requestId, restaurantId, staffId })) throw fail(409, 'Only a waiting request can be cancelled');
  throw fail(404, 'Not found');
}

export async function listForTeam(restaurantId, status = 'pending') {
  const filter = { restaurantId };
  if (status !== 'all') filter.status = status;
  const rows = await LeaveRequest.find(filter).sort({ fromYmd: 1 }).limit(200).lean();
  const staff = await Staff.find({ _id: { $in: rows.map((r) => r.staffId) } }).select('name').lean();
  const names = new Map(staff.map((s) => [String(s._id), s.name || '']));
  return rows.map((r) => ({ ...r, name: names.get(String(r.staffId)) || '' }));
}

async function loadDecidable({ restaurantId, requestId, actor }) {
  if (!mongoose.isValidObjectId(requestId)) throw fail(404, 'Not found');
  const req = await LeaveRequest.findOne({ _id: requestId, restaurantId }).lean();
  if (!req) throw fail(404, 'Not found');
  assertDecidable(req, actor);
  return req;
}

export async function rejectLeave(requestId, actor, { restaurantId, note }) {
  const req = await loadDecidable({ restaurantId, requestId, actor });
  const done = await LeaveRequest.findOneAndUpdate(
    { _id: requestId, restaurantId, status: 'pending' },
    { $set: { status: 'rejected', decidedBy: oid(actor.id), decidedAt: new Date(), decisionNote: String(note ?? '').trim().slice(0, 300) } },
    { new: true },
  ).lean();
  if (!done) throw fail(409, 'This request has already been decided');
  await notifyDecision({ restaurantId, staffId: req.staffId, kind: 'leave', requestId, title: 'Leave rejected' });
  return done;
}

/**
 * Approve and write the leave into the register.
 *
 * Locked days are checked BEFORE the request is claimed, so a refusal leaves the
 * request pending and the register untouched. Dates with no register are not
 * fabricated here: the prefill picks the approved leave up when the register
 * opens. Draft registers are updated per entry with a `status: 'draft'` filter,
 * so a day that locks between the check and the write is skipped, not edited.
 */
export async function approveLeave(requestId, actor, { restaurantId, leavePaid }) {
  if (typeof leavePaid !== 'boolean') throw fail(400, 'Say whether the leave is paid');
  const req = await loadDecidable({ restaurantId, requestId, actor });
  const dates = datesInRange(req.fromYmd, req.toYmd);

  const docs = await DailyAttendance.find({ restaurantId, date: { $in: dates.map(markerOf) } }).select('date status').lean();
  const lockedYmds = docs.filter((d) => d.status === 'locked').map((d) => d.date.toISOString().slice(0, 10)).sort();
  if (lockedYmds.length) {
    throw fail(409, `Some dates are already closed: ${lockedYmds.join(', ')}. Ask the owner to reopen them.`, { lockedYmds });
  }

  const claimed = await LeaveRequest.findOneAndUpdate(
    { _id: requestId, restaurantId, status: 'pending' },
    { $set: { status: 'approved', leavePaid, decidedBy: oid(actor.id), decidedAt: new Date() } },
    { new: true },
  ).lean();
  if (!claimed) throw fail(409, 'This request has already been decided');

  const marks = await AttendanceMark.find({
    restaurantId, staffId: req.staffId, accepted: true, date: { $in: dates.map(markerOf) },
  }).select('date').lean();
  const marked = new Set(marks.map((m) => m.date.toISOString().slice(0, 10)));
  const existing = new Set(docs.map((d) => d.date.toISOString().slice(0, 10)));
  const employment = await StaffEmployment.findOne({ restaurantId, staffId: req.staffId }).lean();
  const leaveRow = { staffId: req.staffId, fromYmd: req.fromYmd, toYmd: req.toYmd, leaveType: req.leaveType, leavePaid };
  const history = { at: new Date(), by: oid(actor.id), byName: actor.name || '', action: 'leave_approved' };

  const skippedYmds = [];
  const lockedSkippedYmds = [];
  for (const ymd of dates) {
    if (marked.has(ymd)) { skippedYmds.push(ymd); continue; }
    if (!existing.has(ymd)) continue;   // prefill carries it when the register opens
    const date = markerOf(ymd);
    const res = await DailyAttendance.updateOne(
      { restaurantId, date, status: 'draft', entries: { $elemMatch: { staffId: req.staffId, status: { $ne: 'week_off' } } } },
      {
        $set: {
          'entries.$.status': 'leave', 'entries.$.leaveType': req.leaveType, 'entries.$.leavePaid': leavePaid,
          'entries.$.inTime': null, 'entries.$.outTime': null, 'entries.$.shiftCount': null,
          'entries.$.lateMinutes': null, 'entries.$.incomplete': false,
        },
        $push: { editHistory: history },
      },
    );
    if (res.matchedCount) continue;
    const day = await DailyAttendance.findOne({ restaurantId, date }).select('status entries').lean();
    if (!day) continue;
    const row = day.entries.find((e) => String(e.staffId) === String(req.staffId));
    if (day.status === 'locked') { lockedSkippedYmds.push(ymd); continue; }   // locked in the meantime
    if (row) continue;                                                        // a week-off stays a week-off
    // No row for this person yet: additive, and only if they were employed that day.
    const added = employment ? buildPrefillEntries([employment], date, [leaveRow]) : [];
    if (!added.length || added[0].status !== 'leave') continue;               // not employed, or their weekly off
    const pushed = await DailyAttendance.updateOne(
      { restaurantId, date, status: 'draft', 'entries.staffId': { $ne: req.staffId } },
      { $push: { entries: added[0], editHistory: history } },
    );
    if (!pushed.matchedCount) lockedSkippedYmds.push(ymd);
  }

  await notifyDecision({ restaurantId, staffId: req.staffId, kind: 'leave', requestId, title: 'Leave approved' });
  if (skippedYmds.length || lockedSkippedYmds.length) {
    return LeaveRequest.findByIdAndUpdate(requestId, { $set: { skippedYmds, lockedSkippedYmds } }, { new: true }).lean();
  }
  return claimed;
}
