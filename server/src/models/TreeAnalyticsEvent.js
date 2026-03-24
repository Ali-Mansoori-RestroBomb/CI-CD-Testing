import mongoose from 'mongoose';

const { Schema } = mongoose;

const TreeAnalyticsEventSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    nodeId: { type: String, required: true },
    optionLabel: { type: String },
    timestamp: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

TreeAnalyticsEventSchema.index({ restaurantId: 1, timestamp: -1 });
TreeAnalyticsEventSchema.index({ restaurantId: 1, nodeId: 1 });

export default mongoose.model('TreeAnalyticsEvent', TreeAnalyticsEventSchema);
