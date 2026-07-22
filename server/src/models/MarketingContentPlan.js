import mongoose from 'mongoose';

const { Schema } = mongoose;

/** One month's AI-generated social content calendar for a restaurant. */
const PostSchema = new Schema(
  {
    week: { type: Number, min: 1, max: 4 },
    dishName: { type: String, default: '' },
    caption: { type: String, default: '' },
    shotInstruction: { type: String, default: '' },
    hashtags: [{ type: String }],
    bestTime: { type: String, default: '' },
    posted: { type: Boolean, default: false },
    // v2: what drove this post + when it should land (offer/festival get a real date)
    kind: { type: String, enum: ['dish', 'offer', 'festival', 'momentum', 'vibe'], default: 'dish' },
    date: { type: String, default: '' }, // 'YYYY-MM-DD' when tied to an offer/festival day
    offerId: { type: Schema.Types.ObjectId, ref: 'Offer' },
    menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
  },
  { _id: false }
);

const MarketingContentPlanSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    month: { type: String, required: true }, // 'YYYY-MM'
    posts: [PostSchema],
    generatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

MarketingContentPlanSchema.index({ restaurantId: 1, month: 1 }, { unique: true });

export default mongoose.models.MarketingContentPlan || mongoose.model('MarketingContentPlan', MarketingContentPlanSchema);
