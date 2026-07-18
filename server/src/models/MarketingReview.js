import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * A Marketing Kit review capture (NOT the order-tied Review model — marketing-tier
 * restaurants have no orders). One doc per completed AI generation.
 */
const MarketingReviewSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    name: { type: String, default: '' },
    phone: { type: String, default: '' },
    aspects: [{ type: String, enum: ['ambience', 'food', 'service'] }],
    dishes: [
      {
        menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
        name: { type: String },
      },
    ],
    freeText: { type: String, maxlength: 300, default: '' },
    variants: [{ type: String }],
    selectedText: { type: String, default: '' },
    /** Whether the "Post on Google" step was shown (false once dailyGoogleTarget is met). */
    googleOffered: { type: Boolean, default: false },
    /** Customer tapped "Copy & post on Google" (self-reported click, not proof of posting). */
    googleClicked: { type: Boolean, default: false },
    /** IST calendar day 'YYYY-MM-DD' — set by the controller; drives daily target/cap counts. */
    ymdIST: { type: String, required: true },
  },
  { timestamps: true }
);

MarketingReviewSchema.index({ restaurantId: 1, createdAt: -1 });
MarketingReviewSchema.index({ restaurantId: 1, ymdIST: 1 });

export default mongoose.models.MarketingReview || mongoose.model('MarketingReview', MarketingReviewSchema);
