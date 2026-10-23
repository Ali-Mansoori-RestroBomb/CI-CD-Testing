import mongoose from 'mongoose';

const { Schema } = mongoose;

/** Where the tap came from. `manager` is a correction entered on someone's behalf. */
export const MARK_SOURCES = ['kiosk', 'app', 'manager'];
export const MARK_KINDS = ['in', 'out'];
/** What the fence decided. `no_location` is ACCEPTED and flagged — an absent
 *  fix cannot prove someone is outside, and a GPS failure must not stop a
 *  person who turned up from being paid. */
export const MARK_VERDICTS = ['ok', 'outside_fence', 'no_location', 'mock_location', 'low_accuracy'];

/**
 * One row per tap of a kiosk. APPEND-ONLY: never updated, never deleted.
 *
 * The single exception is the 90-day purge (selfiePurge.service.js), which
 * deletes the stored object and nulls `selfieKey`/`selfieUrl` while leaving
 * every other field standing — so payroll history and the audit trail survive
 * the face going away.
 *
 * Deliberately NOT a subdocument of DailyAttendance. That entry is the payroll
 * input C's pay run scans, and hanging photo keys and coordinates off it would
 * bloat the most-read document in the module — worse, it would make the entry a
 * mutable record carrying its own proof, so a later manager edit could silently
 * overwrite the evidence for the original mark.
 */
const AttendanceMarkSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    /** UTC-midnight marker for the IST business date — same convention as
     *  DailyAttendance.date, because the two are joined on it. */
    date: { type: Date, required: true },
    kind: { type: String, enum: MARK_KINDS, required: true },
    /** Server clock. Never the client's — a kiosk's clock is not evidence. */
    at: { type: Date, required: true, default: Date.now },

    selfieKey: { type: String, default: null },
    selfieUrl: { type: String, default: null },

    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    /** The browser's own 95% confidence radius, in metres. */
    accuracy: { type: Number, default: null },
    /** SERVER-COMPUTED from lat/lng. A client-supplied distance is ignored —
     *  a kiosk that lies about its own verdict must not be able to write a mark. */
    distanceMeters: { type: Number, default: null },

    verdict: { type: String, enum: MARK_VERDICTS, required: true },
    /** Whether this mark reached the register. A refused attempt is still
     *  written: someone trying to mark from 4km away at 09:02 is exactly the
     *  behaviour the fence exists to catch, and discarding it would hide it. */
    accepted: { type: Boolean, required: true },

    deviceId: { type: String, default: '' },

    source: { type: String, enum: MARK_SOURCES, default: 'kiosk' },
    /** The manager who entered it, when `source` is 'manager'. */
    markedBy: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
    reason: { type: String, default: '' },
    /** The phone reported a mock-location provider. */
    mock: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

/** The review screen's query, and the write-through's "is this the first
 *  accepted in-mark today" test. */
AttendanceMarkSchema.index({ restaurantId: 1, date: 1, staffId: 1 });
/** The purge scans by age over rows that STILL hold an object.
 *  partialFilterExpression, not sparse: `selfieKey` defaults to null, so the
 *  field is always present and `sparse` would exclude nothing — and a row would
 *  stay indexed after the purge nulled its key. `$type: 'string'` is the form
 *  GroupMember and LoyaltyTransaction already use, and the form
 *  migrate-order-external-index.js exists to convert Order's index TO, after
 *  exactly this bug. */
AttendanceMarkSchema.index(
  { selfieKey: 1, at: 1 },
  { partialFilterExpression: { selfieKey: { $type: 'string' } } }
);

export default mongoose.model('AttendanceMark', AttendanceMarkSchema);
