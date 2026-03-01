import mongoose from 'mongoose';

const { Schema } = mongoose;

const WaitlistEntrySchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    tableId: { type: Schema.Types.ObjectId, ref: 'Table' },
    guestName: { type: String },
    partySize: { type: Number },
    status: {
      type: String,
      enum: ['waiting', 'seated', 'cancelled'],
      default: 'waiting',
    },
    viewToken: { type: String },
    priority: { type: Number, default: 0, min: 0, max: 3 },
    priorityNote: { type: String, maxlength: 200 },
    phone: { type: String },
    quotedWaitMinutes: { type: Number },
    seatedAt: { type: Date },
    cancelledAt: { type: Date },
    cancelReason: {
      type: String,
      enum: ['customer_left', 'no_show', 'customer_request', 'staff'],
    },
  },
  { timestamps: true }
);

WaitlistEntrySchema.index({ restaurantId: 1, status: 1, createdAt: 1 });

export default mongoose.model('WaitlistEntry', WaitlistEntrySchema);
