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

const isDupKey = (e) => e && e.code === 11000;

/**
 * Upsert the day and replace this person's reply, in ONE atomic pipeline
 * update (concurrent retries cannot leave two replies for one person).
 * Pipeline updates skip schema validators, so the reply is validated first.
 */
chotuDaySchema.statics.setReply = async function setReply(restaurantId, businessDay, { staffId, value, raw }) {
  // Pipeline stages are not cast: cast ids up front, and keep user text literal.
  if (!mongoose.isValidObjectId(staffId) || !mongoose.isValidObjectId(restaurantId)) {
    const err = new mongoose.Error.ValidationError();
    err.addError('staffId', new mongoose.Error.ValidatorError({ message: 'invalid id', path: 'staffId' }));
    throw err;
  }
  const sid = new mongoose.Types.ObjectId(String(staffId));
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const reply = { staffId: sid, value: value ?? null, raw: raw ?? '', at: new Date() };
  await new this({ restaurantId: rid, businessDay, replies: [reply] }).validate();
  const run = () => this.findOneAndUpdate(
    { restaurantId: rid, businessDay },
    [{
      $set: {
        restaurantId: rid, businessDay,
        createdAt: { $ifNull: ['$createdAt', '$$NOW'] },
        replies: {
          $concatArrays: [
            { $filter: { input: { $ifNull: ['$replies', []] }, cond: { $ne: ['$$this.staffId', sid] } } },
            [{ $literal: reply }],
          ],
        },
      },
    }],
    { upsert: true, new: true },
  );
  try { return await run(); } catch (e) { if (isDupKey(e)) return run(); throw e; }
};

export default mongoose.models.ChotuDay || mongoose.model('ChotuDay', chotuDaySchema);
