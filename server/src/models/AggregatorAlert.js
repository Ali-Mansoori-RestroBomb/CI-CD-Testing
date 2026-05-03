import mongoose from 'mongoose';

const { Schema } = mongoose;

const AggregatorAlertSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    type: {
      type: String,
      enum: [
        'unmapped_item',
        'auto_cancelled',
        'mapping_needed',
        'outlet_paused',
        'sync_failed',
        'parse_failed',
        'orphan_webhook',
        'reject_unconfirmed',
        'dyno_error',
      ],
      required: true,
    },
    payload: { type: Schema.Types.Mixed },
    dismissedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

AggregatorAlertSchema.index({ restaurantId: 1, dismissedAt: 1, createdAt: -1 });

export default mongoose.model('AggregatorAlert', AggregatorAlertSchema);
