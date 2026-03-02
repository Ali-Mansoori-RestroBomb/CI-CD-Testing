import mongoose from 'mongoose';

const { Schema } = mongoose;

const PriceVariantSchema = new Schema(
  { key: { type: String, required: true }, label: { type: String, required: true }, price: { type: Number, required: true } },
  { _id: false }
);

const MenuItemSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    category: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String },
    price: { type: Number, required: true },
    priceVariants: { type: [PriceVariantSchema], default: undefined },
    variantType: {
      type: String,
      enum: ['portion', 'zone', 'serving', 'piece', 'custom'],
      default: undefined,
    },
    imageUrl: { type: String },
    isVeg: { type: Boolean, default: true },
    isJain: { type: Boolean, default: false },
    isVegan: { type: Boolean, default: false },
    spiceLevel: {
      type: String,
      enum: ['none', 'mild', 'medium', 'hot'],
      default: 'none',
    },
    prepTime: { type: Number, default: 10 },
    isAvailable: { type: Boolean, default: true },
    unavailableReason: { type: String, maxlength: 100 },
    isTodaysSpecial: { type: Boolean, default: false },
    isChefSpecial: { type: Boolean, default: false },
    availableInSlots: { type: [String], default: undefined },
    sortOrder: { type: Number, default: 0 },
    avgRating: { type: Number, default: 0 },
    reviewCount: { type: Number, default: 0 },
    ingredients: { type: String },
    allergens: { type: [String], default: undefined },
    tasteProfile: { type: String },
  },
  { timestamps: true }
);

MenuItemSchema.index({ restaurantId: 1, category: 1 });

export default mongoose.model('MenuItem', MenuItemSchema);
