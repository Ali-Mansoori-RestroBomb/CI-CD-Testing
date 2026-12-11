import mongoose from 'mongoose';

const { Schema } = mongoose;

const kitchenStatSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
  avgPrepSec: { type: Number, required: true },
  sampleCount: { type: Number, default: 0 },
  updatedAt: { type: Date, default: Date.now },
});

kitchenStatSchema.index({ restaurantId: 1, menuItemId: 1 }, { unique: true });

export default mongoose.models.KitchenStat || mongoose.model('KitchenStat', kitchenStatSchema);
