import mongoose from 'mongoose';
import Staff from '../models/Staff.js';
import AttendanceMark from '../models/AttendanceMark.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** Same cap, AND the same inclusive-span arithmetic, as
 *  attendance.controller.js:monthGrid — one screenful of history, not an
 *  unbounded scan a manager can trigger by editing a query string. The two
 *  screens must agree on what a "92-day range" is; see the span calculation
 *  below. */
const MAX_RANGE_DAYS = 92;

const parseYmd = (raw) => (YMD.test(String(raw || '')) ? new Date(`${raw}T00:00:00.000Z`) : null);

function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/** Refused first, then flagged, then clean. The owner opens this screen to find
 *  the exceptions; making them scroll for them would defeat it. */
const VERDICT_RANK = { outside_fence: 0, low_accuracy: 0, mock_location: 0, no_location: 1, ok: 2 };

/**
 * The marks behind a day's register, or one person's marks over a window.
 *
 * This screen is the ENTIRE detection mechanism the design has — neither the
 * GPS fix nor the selfie is tamper-proof, so what catches cheating is a human
 * noticing the same face at the same angle thirty days running. It ships with
 * the feature, not after it.
 */
export async function listMarks(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { date, staffId, from, to } = req.query || {};

    let filter;
    if (date) {
      const d = parseYmd(date);
      if (!d) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
      filter = { restaurantId, date: d };
    } else if (staffId && from && to) {
      if (!mongoose.isValidObjectId(String(staffId))) {
        return res.status(400).json({ error: 'staffId must be an id' });
      }
      const f = parseYmd(from);
      const t = parseYmd(to);
      if (!f || !t) return res.status(400).json({ error: 'from and to must be YYYY-MM-DD' });
      if (t < f) return res.status(400).json({ error: 'to must not precede from' });
      // Inclusive span, same formula as monthGrid (attendance.controller.js):
      // from === to is a 1-day span, not a 0-day one.
      const span = Math.round((t - f) / 86_400_000) + 1;
      if (span > MAX_RANGE_DAYS) {
        return res.status(400).json({ error: `Range must be ${MAX_RANGE_DAYS} days or fewer` });
      }
      filter = { restaurantId, staffId: new mongoose.Types.ObjectId(String(staffId)), date: { $gte: f, $lte: t } };
    } else {
      return res.status(400).json({ error: 'Pass either date, or staffId with from and to' });
    }

    const marks = await AttendanceMark.find(filter).sort({ date: -1, at: -1 }).lean();

    // Bounded by the result set, not by headcount: a restaurant's whole
    // roster is not the point of this query, the names behind the marks
    // that actually came back are.
    const staffIds = [...new Set(marks.map((m) => String(m.staffId)))];
    const names = new Map(
      (await Staff.find({ restaurantId, _id: { $in: staffIds } }).select('_id name').lean())
        .map((s) => [String(s._id), s.name || '']),
    );

    const rows = marks
      .map((m) => ({
        id: String(m._id),
        staffId: String(m.staffId),
        name: names.get(String(m.staffId)) || '',
        // Both timestamp fields stringified the same way — a mixed
        // Date/string row shape is what Task 13 would have to guess at.
        date: m.date.toISOString(),
        at: m.at.toISOString(),
        kind: m.kind,
        verdict: m.verdict,
        accepted: m.accepted,
        distanceMeters: m.distanceMeters,
        accuracy: m.accuracy,
        // null once the 90-day purge has run. The row survives; the face does not.
        selfieUrl: m.selfieUrl,
        deviceId: m.deviceId,
      }))
      // Verdict rank only. Newest-first WITHIN a rank is not decided here —
      // it comes from the DB query's own `{ date: -1, at: -1 }` sort above,
      // preserved because Array.prototype.sort has been a STABLE sort since
      // Node 11: a comparator that returns 0 for two same-rank rows leaves
      // them in the order they arrived in. Do not add an `at` tiebreak back
      // in here "for clarity" — that would just be a second line computing
      // the same ordering the DB sort already guarantees. If the DB sort
      // above is ever removed or its `at` clause dropped, the ordering MUST
      // move into this comparator, or newest-first breaks silently.
      .sort((a, b) => VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict]);

    return res.json({ marks: rows });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
