import mongoose from 'mongoose';

const { Schema } = mongoose;

const DynoCatalogSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    vendor: { type: String, enum: ['swiggy', 'zomato'], required: true },
    payload: { type: Schema.Types.Mixed },
    fetchedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

DynoCatalogSchema.index({ restaurantId: 1, vendor: 1 }, { unique: true });

export default mongoose.model('DynoCatalog', DynoCatalogSchema);
