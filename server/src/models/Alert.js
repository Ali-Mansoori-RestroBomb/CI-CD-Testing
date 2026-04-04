import mongoose from 'mongoose';

const { Schema } = mongoose;

const AlertSchema = new Schema({
  type: {
    type: String,
    enum: ['no_orders', 'volume_drop', 'no_login', 'health_decline', 'trial_expiring'],
    required: true,
  },
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  restaurantName: { type: String, required: true },
  message: { type: String, required: true },
  severity: {
    type: String,
    enum: ['warning', 'critical'],
    required: true,
  },
  dismissedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  createdAt: { type: Date, default: Date.now },
});

AlertSchema.index({ dismissedBy: 1, createdAt: -1 });
AlertSchema.index({ restaurantId: 1, type: 1 });

export default mongoose.model('Alert', AlertSchema);
