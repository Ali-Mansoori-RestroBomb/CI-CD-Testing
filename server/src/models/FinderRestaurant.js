import mongoose from 'mongoose';

const { Schema } = mongoose;

const FinderRestaurantSchema = new Schema(
  {
    finderSlug: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    area: { type: String, required: true },
    subArea: String,
    city: { type: String, required: true, default: 'mumbai', index: true },

    geo: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true }, // [lng, lat]
    },

    cuisines: { type: [String], default: [] },
    priceBand: { type: String, enum: ['value', 'mid', 'premium'], required: true },
    perHeadInr: Number,
    dietary: { type: [String], default: [] },

    attributes: {
      ambience: { type: [String], default: [] },
      dj: { type: Boolean, default: false },
      liveMusic: { type: Boolean, default: false },
      bar: { type: Boolean, default: false },
      outdoor: { type: Boolean, default: false },
      seatingType: String,
      noiseLevel: { type: String, enum: ['quiet', 'moderate', 'lively'], default: 'moderate' },
      groupFriendly: { type: Boolean, default: false },
      // ── v2 additions (2026-05-28) — deeper signal for the matchmaker ─────
      // NB: enricher writes snake_case (Pydantic .model_dump()), so the
      // Mongo paths are signature_dishes / specialty_cuisine. Keep both
      // declarations here in snake_case to avoid a silent rename on read.
      signature_dishes: { type: [String], default: [] },
      activities: { type: [String], default: [] },
      audience: { type: [String], default: [] },
      specialty_cuisine: { type: String, default: null },
      // ── v3 additions (2026-05-28) — Indian context layer for fair ranking.
      // See docs/finder/v0-ranking-spec.md for the full algorithm.
      dietary_nuance: { type: [String], default: [] },
      indian_occasions: { type: [String], default: [] },
      negative_signals: { type: [String], default: [] },
      // Sparse map cuisine→confidence 0..1. Mongoose Mixed lets it stay loose.
      specialty_strength: { type: mongoose.Schema.Types.Mixed, default: {} },
      reviewer_cohort_quality: { type: Number, default: 0.5, min: 0, max: 1 },
      enrichment: {
        source: String,
        confidence: { type: Number, default: 0, min: 0, max: 1 },
        sampledReviewIds: [String],
        enrichedAt: Date,
        // schema_version gates re-enrichment runs. v3 = Wave 3 Indian-context
        // schema. enrich_redo.py filters for schema_version != current.
        schema_version: { type: String, default: null },
      },
    },

    openHours: [{ day: Number, open: String, close: String }],

    sources: {
      osm: { id: String, fetchedAt: Date },
      google: { placeId: String, fetchedAt: Date, rating: Number, reviewCount: Number },
      zomato: {
        url: String,
        fetchedAt: Date,
        rating: Number,
        reviewCount: Number,
        facets: Schema.Types.Mixed,
      },
      swiggy: { url: String, fetchedAt: Date, rating: Number, reviewCount: Number },
    },

    offers: [{ source: String, text: String, validUntil: Date }],
    posRestaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null },
    status: {
      type: String,
      enum: ['active', 'duplicate', 'flagged', 'hidden'],
      default: 'active',
      index: true,
    },
  },
  { timestamps: true }
);

FinderRestaurantSchema.index({ geo: '2dsphere' });
FinderRestaurantSchema.index({ city: 1, area: 1, priceBand: 1 });
FinderRestaurantSchema.index({ cuisines: 1 });
FinderRestaurantSchema.index({ status: 1, updatedAt: -1 });

export default mongoose.model('FinderRestaurant', FinderRestaurantSchema);
