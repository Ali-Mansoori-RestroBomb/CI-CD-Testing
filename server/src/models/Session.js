import mongoose from 'mongoose';
import { sessionCacheInvalidation } from './plugins/authCacheInvalidation.js';

const { Schema } = mongoose;

const SessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    userModel: { type: String, enum: ['Restaurant', 'Staff', 'RestaurantGroup'], required: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: false },

    tokenHash: { type: String, required: true, unique: true },

    browser: { type: String, default: 'Unknown' },
    os: { type: String, default: 'Unknown' },
    deviceType: { type: String, enum: ['Mobile', 'Tablet', 'Desktop'], default: 'Desktop' },
    ip: { type: String, default: '' },

    lastActive: { type: Date, default: Date.now },

    isRevoked: { type: Boolean, default: false },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// tokenHash's unique index is declared on the field above; declaring it here too
// only produced Mongoose's "Duplicate schema index" warning on every boot.
SessionSchema.index({ userId: 1, isRevoked: 1 });
SessionSchema.index({ restaurantId: 1, isRevoked: 1 });
SessionSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

// PERF-005: cached session / plan lookups (services/authCache.js) are invalidated on write.
SessionSchema.plugin(sessionCacheInvalidation);

export default mongoose.model('Session', SessionSchema);
