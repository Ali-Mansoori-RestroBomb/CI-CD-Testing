import mongoose from 'mongoose';

const { Schema } = mongoose;

const FinderWaitlistSchema = new Schema(
  {
    city: { type: String, required: true, index: true },
    phone: String,
    email: String,
    deviceId: { type: String, required: true },
    sourceQuery: String,
  },
  { timestamps: true }
);

FinderWaitlistSchema.index({ city: 1, createdAt: -1 });
FinderWaitlistSchema.index({ deviceId: 1 });

export default mongoose.model('FinderWaitlist', FinderWaitlistSchema);
