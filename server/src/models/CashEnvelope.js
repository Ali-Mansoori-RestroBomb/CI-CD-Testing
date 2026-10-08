import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One document per outlet: where the cash-envelope count starts, and a running
 * total of live (non-voided) deposits taken to the bank since. Replaces the
 * old `settings.cashEnvelope` + `rev` scheme on Restaurant (see
 * envelope.service.js's top comment for why) — its own collection with a
 * unique `restaurantId` lets `startEnvelope` and `createDeposit` use ordinary
 * atomic single-document `updateOne` calls instead of a hand-rolled
 * optimistic-lock counter racing against a shared Restaurant.settings
 * subdocument that any other settings save could also stomp.
 */
const CashEnvelopeSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true },
    startedAt: { type: Date, default: null },
    openingBalance: { type: Number, default: 0 },
    /** Sum of live (non-voided) deposits' amounts, in PAISE, since startedAt.
     *  Only envelope.service increments/decrements this — see createDeposit/voidDeposit. */
    depositedPaise: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export default mongoose.models.CashEnvelope || mongoose.model('CashEnvelope', CashEnvelopeSchema);
