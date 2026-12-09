import mongoose from 'mongoose';

const { Schema } = mongoose;

const OfferMenuItemSchema = new Schema(
  {
    menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
    name: { type: String, required: true },
    originalPrice: { type: Number, required: true },
  },
  { _id: false }
);

const InventoryAlertSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    ingredientName: { type: String, required: true },
    alertType: {
      type: String,
      enum: ['expiring', 'low_stock', 'overstock', 'waste_pattern', 'stock_apply_failed'],
      required: true,
    },
    severity: {
      type: String,
      enum: ['info', 'warning', 'critical'],
      default: 'info',
    },
    details: { type: Schema.Types.Mixed, default: {} },
    suggestedAction: { type: String },
    status: {
      type: String,
      enum: ['pending', 'seen', 'acted', 'dismissed'],
      default: 'pending',
    },
    offer: {
      menuItems: [OfferMenuItemSchema],
      discountPercent: Number,
      title: String,
      description: String,
      validFrom: Date,
      validUntil: Date,
    },
    offerStatus: {
      type: String,
      enum: ['suggested', 'approved', 'rejected'],
      default: null,
    },
    brainAlertId: { type: String },
    actedAt: { type: Date },
  },
  { timestamps: true }
);

InventoryAlertSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
InventoryAlertSchema.index({ restaurantId: 1, ingredientId: 1, alertType: 1, status: 1 });
InventoryAlertSchema.index({ brainAlertId: 1 }, { sparse: true });

export default mongoose.model('InventoryAlert', InventoryAlertSchema);
