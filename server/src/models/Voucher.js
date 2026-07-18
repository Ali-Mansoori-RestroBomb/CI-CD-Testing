import mongoose from 'mongoose';

const { Schema } = mongoose;

/** Marketing Kit reward voucher — redeemed at the counter via the owner Redeem screen. */
const VoucherSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    phone: { type: String, default: '' },
    /** 6-char Crockford code (utils/shortCode.js alphabet), unique per restaurant. */
    code: { type: String, required: true, uppercase: true },
    source: { type: String, enum: ['follow', 'points', 'winback', 'referral'], required: true },
    /** Scratch-card tier the customer revealed (follow rewards). */
    tier: { type: String, enum: ['common', 'lucky', 'jackpot'], default: 'common' },
    rewardText: { type: String, default: '' },
    status: { type: String, enum: ['active', 'used', 'expired'], default: 'active' },
    expiresAt: { type: Date, required: true },
    redeemedAt: { type: Date },
    redeemedBy: {
      userId: { type: Schema.Types.ObjectId },
      name: { type: String },
    },
  },
  { timestamps: true }
);

VoucherSchema.index({ restaurantId: 1, code: 1 }, { unique: true });
/** One follow-reward per phone per restaurant (race-safe at the index). */
VoucherSchema.index(
  { restaurantId: 1, phone: 1, source: 1 },
  { unique: true, partialFilterExpression: { source: 'follow' } }
);
VoucherSchema.index({ restaurantId: 1, phone: 1, status: 1 });

export default mongoose.models.Voucher || mongoose.model('Voucher', VoucherSchema);
