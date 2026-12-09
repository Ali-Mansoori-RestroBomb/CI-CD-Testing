import mongoose from 'mongoose';

const { Schema } = mongoose;

const NoteSchema = new Schema({
  body: { type: String, required: true },
  addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  addedByName: { type: String },
  timestamp: { type: Date, default: Date.now },
}, { _id: true });

const FollowUpSchema = new Schema({
  scheduledAt: { type: Date, required: true },
  type: { type: String, enum: ['call', 'email', 'whatsapp', 'demo'], required: true },
  completed: { type: Boolean, default: false },
  completedAt: { type: Date },
  outcome: { type: String },
  addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  addedByName: { type: String },
}, { _id: true });

const LeadSchema = new Schema(
  {
    name: { type: String },
    restaurantName: { type: String },
    city: { type: String },
    phone: { type: String },
    email: { type: String },
    tableCount: { type: Number },
    segment: {
      type: String,
      enum: ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel', 'other'],
    },
    estimatedMonthlyRevenue: { type: Number },
    source: {
      type: String,
      // Union of both sides of the website-revamp merge: this branch added
      // 'website_v3' (kept so leads already stored under it still validate,
      // even though the site now posts 'website'), test added 'upgrade_request'.
      enum: ['website', 'website_v2', 'website_v3', 'manual', 'referral', 'event', 'social', 'upgrade_request', 'other'],
      default: 'website',
    },
    sourcePage: { type: String },      // which page/CTA produced the lead (e.g. 'home_hero')
    currentSoftware: { type: String }, // what they use today (e.g. 'petpooja', 'none')
    referredBy: { type: Schema.Types.ObjectId, ref: 'Restaurant' },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'Admin' },
    assignedToName: { type: String },
    pipelineStatus: {
      type: String,
      enum: ['new', 'contacted', 'demo_scheduled', 'demo_done', 'negotiating', 'converted', 'lost'],
      default: 'new',
    },
    // Deprecated — kept for backward compat with old data
    status: { type: String },
    notes: { type: String },

    notesList: [NoteSchema],
    followUps: [FollowUpSchema],
    convertedToRestaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant' },
    convertedAt: { type: Date },
    lostAt: { type: Date },
    lostReason: {
      type: String,
      enum: ['too_expensive', 'not_ready', 'chose_competitor', 'no_response', 'not_a_fit', 'other'],
    },
    lostComment: { type: String },
    stageEnteredAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

LeadSchema.index({ pipelineStatus: 1, assignedTo: 1 });
LeadSchema.index({ createdAt: -1 });

export default mongoose.model('Lead', LeadSchema);
