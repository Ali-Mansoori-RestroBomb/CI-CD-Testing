import mongoose from 'mongoose';

const { Schema } = mongoose;

const ComplaintSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    category: { type: String, required: true },
    description: { type: String },
    photos: [{ type: String }],
    status: {
      type: String,
      enum: ['open', 'investigating', 'resolved', 'escalated'],
      default: 'open',
    },
    ownerResponse: { type: String },
    adminNotes: { type: String },
    escalatedAt: { type: Date },
    resolvedAt: { type: Date },
    autoFlagged: { type: Boolean, default: false },
    // Assignment
    assignedTo: { type: Schema.Types.ObjectId, ref: 'Admin' },
    assignedToName: { type: String },
    priority: {
      type: String,
      enum: ['normal', 'urgent'],
      default: 'normal',
    },
    // SLA tracking
    firstResponseAt: { type: Date },
    // Resolution
    resolutionType: {
      type: String,
      enum: ['refund', 'apology', 'warning_issued', 'bug_fixed', 'feature_noted', 'no_action'],
    },
    resolutionSummary: { type: String, maxlength: 500 },
    // Internal notes
    internalNotes: [
      {
        body: { type: String },
        addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
        addedByName: { type: String },
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

ComplaintSchema.index({ orderId: 1 });
ComplaintSchema.index({ restaurantId: 1, status: 1 });
ComplaintSchema.index({ assignedTo: 1, status: 1 });

export default mongoose.model('Complaint', ComplaintSchema);
