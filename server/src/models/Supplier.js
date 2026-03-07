import mongoose from 'mongoose';

const { Schema } = mongoose;

const SupplierSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true },
    contactName: { type: String },
    phone: { type: String },
    email: { type: String },
    items: [{ type: Schema.Types.ObjectId, ref: 'Ingredient' }],
    paymentTerms: { type: String },
    leadTimeDays: { type: Number, default: 1 },
    notes: { type: String },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

SupplierSchema.index({ restaurantId: 1 });

export default mongoose.model('Supplier', SupplierSchema);
