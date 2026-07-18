import mongoose from 'mongoose';

const { Schema } = mongoose;

/** A Marketing Kit event (screening / quiz night / kitty / live music) with RSVPs. */
const MarketingEventSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    template: {
      type: String,
      enum: ['match_screening', 'quiz_night', 'kitty_party', 'live_music', 'custom'],
      default: 'custom',
    },
    title: { type: String, required: true, maxlength: 120 },
    eventDate: { type: Date, required: true },
    details: { type: String, default: '', maxlength: 500 },
    inviteText: { type: String, default: '', maxlength: 1200 },
    rsvps: [
      {
        name: { type: String, default: '' },
        phone: { type: String, required: true },
        people: { type: Number, default: 1 },
        at: { type: Date, default: Date.now },
      },
    ],
    status: { type: String, enum: ['draft', 'announced', 'done'], default: 'draft' },
  },
  { timestamps: true }
);

MarketingEventSchema.index({ restaurantId: 1, eventDate: -1 });

export default mongoose.models.MarketingEvent || mongoose.model('MarketingEvent', MarketingEventSchema);
