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
      // NB: the enricher writes snake_case (Pydantic .model_dump()) and the
      // Sling ranking path reads attributes.seating_type / live_music /
      // noise_level / group_friendly. These were declared camelCase here,
      // which silently mismatched the actual Mongo paths (audit M4). Aligned
      // to snake_case so the Node model reflects the real document shape.
      live_music: { type: Boolean, default: false },
      bar: { type: Boolean, default: false },
      outdoor: { type: Boolean, default: false },
      seating_type: String,
      noise_level: { type: String, enum: ['quiet', 'moderate', 'lively'], default: 'moderate' },
      group_friendly: { type: Boolean, default: false },
      // ── v2 additions (2026-05-28) — deeper signal for the matchmaker ─────
      // (signature_dishes / specialty_cuisine etc. already snake_case below.)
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
      google: {
        placeId: String,
        fetchedAt: Date,
        rating: Number,
        reviewCount: Number,
        name: String,
        photosCount: Number,
        hasHours: Boolean,
        hasWebsite: Boolean,
        hasPhone: Boolean,
        hasSummary: Boolean,
        /** 5 most recent Google reviews (Places API refresh, Marketing Kit) — style anchors + owner Reviews page. */
        recentReviews: [
          {
            author: String,
            rating: Number,
            text: String,
            publishedAt: Date,
          },
        ],
      },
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
