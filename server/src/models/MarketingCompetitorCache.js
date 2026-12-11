import mongoose from 'mongoose';

const { Schema } = mongoose;

// Weekly cache of the competitor-radar payload — one Google Places Nearby Search
// per restaurant per week (freshness guarded in the controller).
const MarketingCompetitorCacheSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true },
    payload: { type: Schema.Types.Mixed },
    fetchedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export default mongoose.models.MarketingCompetitorCache
  || mongoose.model('MarketingCompetitorCache', MarketingCompetitorCacheSchema);
