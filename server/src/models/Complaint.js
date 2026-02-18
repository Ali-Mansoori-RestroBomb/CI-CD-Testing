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
  },
  { timestamps: true }
);

ComplaintSchema.index({ orderId: 1 });
ComplaintSchema.index({ restaurantId: 1, status: 1 });

export default mongoose.model('Complaint', ComplaintSchema);
