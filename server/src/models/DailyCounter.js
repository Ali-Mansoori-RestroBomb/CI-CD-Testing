import mongoose from 'mongoose';

const { Schema } = mongoose;

const DailyCounterSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    date: { type: String, required: true },
    counter: { type: Number, default: 0 },
  },
  { timestamps: false }
);

DailyCounterSchema.index({ restaurantId: 1, date: 1 }, { unique: true });

export default mongoose.model('DailyCounter', DailyCounterSchema);
