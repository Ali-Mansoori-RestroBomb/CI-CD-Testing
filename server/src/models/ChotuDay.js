import mongoose from 'mongoose';

/**
 * One row per outlet per outlet-local business day: Chotu's score for the
 * day plus each person's 1-5 reply. `replies[].staffId` is the replier's
 * `req.user.id` (owner = restaurant `_id`, staff = `Staff._id`).
 */
const { ObjectId, Mixed } = mongoose.Schema.Types;

const isScore = (v) => v == null || (Number.isInteger(v) && v >= 1 && v <= 5);

const chotuDaySchema = new mongoose.Schema({
  restaurantId: { type: ObjectId, ref: 'Restaurant', required: true },
  businessDay: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  score: { type: Number, default: null, validate: { validator: isScore, message: 'score must be an integer 1-5' } },
  reasons: {
    type: [{ _id: false, key: { type: String, required: true }, text: { type: String, required: true } }],
    validate: { validator: (v) => v.length <= 2, message: 'at most 2 reasons' },
  },
  inputs: { type: Mixed, default: {} },
  computedAt: { type: Date, default: null },
  replies: [{
    _id: false,
    staffId: { type: ObjectId, required: true },
    value: { type: Number, default: null, validate: { validator: isScore, message: 'value must be an integer 1-5' } },
    raw: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  }],
}, { timestamps: true });

chotuDaySchema.index({ restaurantId: 1, businessDay: 1 }, { unique: true });
chotuDaySchema.index({ 'replies.staffId': 1 });

/** Upsert the day and replace this person's reply. */
chotuDaySchema.statics.setReply = async function setReply(restaurantId, businessDay, { staffId, value, raw }) {
  const filter = { restaurantId, businessDay };
  await this.findOneAndUpdate(filter, { $setOnInsert: { restaurantId, businessDay } }, { upsert: true, new: true });
  // Mongo refuses $pull and $push on the same path in one update.
  await this.updateOne(filter, { $pull: { replies: { staffId } } });
  return this.findOneAndUpdate(
    filter,
    { $push: { replies: { staffId, value: value ?? null, raw: raw ?? '', at: new Date() } } },
    { new: true, runValidators: true },
  );
};

export default mongoose.models.ChotuDay || mongoose.model('ChotuDay', chotuDaySchema);
