import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One real supplier across a chain's outlets. Outlet Supplier rows are per
 * restaurant with no phone/GSTIN to match on, so links are made deliberately
 * (the screen only suggests by name). An outlet supplier belongs to at most
 * one chain supplier per group.
 */
const ChainSupplierSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', required: true, index: true },
    name: { type: String, required: true, trim: true },
    links: {
      type: [{
        _id: false,
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
        supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
      }],
      default: [],
    },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true },
);

ChainSupplierSchema.index(
  { groupId: 1, 'links.supplierId': 1 },
  { unique: true, partialFilterExpression: { 'links.supplierId': { $exists: true } } },
);

export default mongoose.models.ChainSupplier || mongoose.model('ChainSupplier', ChainSupplierSchema);
