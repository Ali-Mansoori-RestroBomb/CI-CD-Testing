import mongoose from 'mongoose';

const { Schema } = mongoose;

const MrrSnapshotSchema = new Schema({
  month: { type: String, required: true, unique: true },
  mrr: { type: Number, required: true },
  restaurantCount: { type: Number, required: true },
  bySegment: { type: Schema.Types.Mixed, default: {} },
  byTier: { type: Schema.Types.Mixed, default: {} },
  createdAt: { type: Date, default: Date.now },
});

export default mongoose.model('MrrSnapshot', MrrSnapshotSchema);
