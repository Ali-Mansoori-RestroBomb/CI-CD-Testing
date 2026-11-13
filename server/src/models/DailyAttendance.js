import mongoose from 'mongoose';

const { Schema } = mongoose;

export const ATTENDANCE_STATUSES = ['present', 'absent', 'half_day', 'week_off', 'leave'];
export const LEAVE_TYPES = ['casual', 'sick', 'earned', 'other'];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const hhmm = {
  type: String,
  default: null,
  validate: { validator: (v) => v == null || HHMM.test(v), message: 'must be HH:mm' },
};

const EntrySchema = new Schema(
  {
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    status: { type: String, enum: ATTENDANCE_STATUSES, required: true },
    leaveType: { type: String, enum: [...LEAVE_TYPES, null], default: null },
    /** null means "C's rules decide". A set value is a manager override —
     *  "this one's on me" — which the payroll run must honour rather than
     *  recompute. Entitlement policy lives in C, never here, so one place
     *  decides whether a day gets paid. */
    leavePaid: { type: Boolean, default: null },
    inTime: { ...hhmm },
    outTime: { ...hhmm },
    shiftCount: { type: Number, default: null, min: 0 },
    /** Computed at lock and then FROZEN. If a duty timing changes in March,
     *  February's lateness must stay what it was. */
    lateMinutes: { type: Number, default: null },
    /** Minutes before dutyStart / before dutyEnd / after dutyEnd. Null = not measured. */
    earlyArrivalMinutes: { type: Number, default: null },
    earlyExitMinutes: { type: Number, default: null },
    lateExitMinutes: { type: Number, default: null },
    /** Set at lock when this row failed validation. A day locks even when
     *  incomplete — refusing would leave the register permanently open, which
     *  is worse — so the bad rows are marked instead. */
    incomplete: { type: Boolean, default: false },
    note: { type: String, trim: true, default: '' },
  },
  { _id: true }
);

const DailyAttendanceSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    /** UTC-midnight marker for the IST business date. */
    date: { type: Date, required: true },
    status: { type: String, enum: ['draft', 'locked'], default: 'draft' },
    /** null when the boundary cron locked it rather than a person. */
    lockedBy: { type: Schema.Types.ObjectId, default: null },
    lockedAt: { type: Date, default: null },
    entries: [EntrySchema],
    /** Backdating is a genuine fraud surface and attribution is the only
     *  defence. Unlike `Expense.editHistory` (a structured `changes[]` of
     *  field/from/to, `default: undefined`), this is a flat action log
     *  (`action: String`, `default: []`) — one row per lock/reopen/edit
     *  event, not a diff of what changed. */
    editHistory: {
      type: [{
        _id: false,
        at: { type: Date, required: true },
        by: { type: Schema.Types.ObjectId, default: null },
        byName: { type: String, default: '' },
        action: { type: String, default: '' },
      }],
      default: () => [],
    },
  },
  { timestamps: true }
);

DailyAttendanceSchema.index({ restaurantId: 1, date: 1 }, { unique: true });

export default mongoose.model('DailyAttendance', DailyAttendanceSchema);
