import mongoose from 'mongoose';

const { Schema } = mongoose;

/** Push token of one staff phone, tied to the login session that registered it
 *  so logging out can drop it. */
const StaffDeviceTokenSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    sessionId: { type: String, required: true },
    token: { type: String, required: true, unique: true },
    platform: { type: String, enum: ['android'], default: 'android' },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

StaffDeviceTokenSchema.index({ restaurantId: 1, staffId: 1 });
StaffDeviceTokenSchema.index({ sessionId: 1 });

export default mongoose.model('StaffDeviceToken', StaffDeviceTokenSchema);
