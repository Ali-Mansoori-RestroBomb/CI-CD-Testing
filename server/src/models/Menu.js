import mongoose from 'mongoose';

const { Schema } = mongoose;

const MenuSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, default: 'Main Menu' },
  },
  { timestamps: true }
);

MenuSchema.index({ restaurantId: 1 });

export default mongoose.model('Menu', MenuSchema);
