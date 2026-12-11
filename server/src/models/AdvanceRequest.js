import mongoose from 'mongoose';
import { REQUEST_STATUSES } from './LeaveRequest.js';

const { Schema } = mongoose;

/** A salary-advance request raised from the staff app. Approval creates a
 *  StaffAdjustment (kind 'advance'); `adjustmentId` points at it. */
const AdvanceRequestSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    /** Rupees, same unit as StaffAdjustment.amount. */
    amount: { type: Number, required: true, min: [0.01, 'amount must be greater than 0'] },
    reason: { type: String, trim: true, default: '' },
    status: { type: String, enum: REQUEST_STATUSES, default: 'pending' },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, default: '' },
    adjustmentId: { type: Schema.Types.ObjectId, ref: 'StaffAdjustment', default: null },
  },
  { timestamps: true }
);

AdvanceRequestSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
AdvanceRequestSchema.index({ restaurantId: 1, staffId: 1, createdAt: -1 });
// One waiting request per person, enforced by the database so two taps cannot both land.
AdvanceRequestSchema.index({ staffId: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });

export default mongoose.model('AdvanceRequest', AdvanceRequestSchema);
