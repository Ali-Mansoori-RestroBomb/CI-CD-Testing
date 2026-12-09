import mongoose from 'mongoose';
import { LEAVE_TYPES } from './DailyAttendance.js';

const { Schema } = mongoose;

export const REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'];

/** A leave request raised from the staff app. Approval writes through to the
 *  attendance register; this row is the request and its decision, nothing more. */
const LeaveRequestSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    /** Inclusive 'YYYY-MM-DD' business dates. */
    fromYmd: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    toYmd: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    leaveType: { type: String, enum: LEAVE_TYPES, required: true },
    reason: { type: String, trim: true, default: '' },
    status: { type: String, enum: REQUEST_STATUSES, default: 'pending' },
    /** Set by the decider; null until decided. */
    leavePaid: { type: Boolean, default: null },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, default: '' },
    /** Dates in the range the approval did not apply to (e.g. a locked day). */
    skippedYmds: { type: [String], default: [] },
    /** Dates that locked between the pre-check and the write, so the leave did not land. */
    lockedSkippedYmds: { type: [String], default: [] },
  },
  { timestamps: true }
);

LeaveRequestSchema.index({ restaurantId: 1, status: 1, fromYmd: 1 });

export default mongoose.model('LeaveRequest', LeaveRequestSchema);
