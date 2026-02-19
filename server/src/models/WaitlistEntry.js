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
  },
  { timestamps: true }
);

WaitlistEntrySchema.index({ restaurantId: 1, status: 1, createdAt: 1 });

export default mongoose.model('WaitlistEntry', WaitlistEntrySchema);
