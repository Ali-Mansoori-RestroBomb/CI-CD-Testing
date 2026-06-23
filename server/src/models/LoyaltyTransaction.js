import mongoose from 'mongoose';

const { Schema } = mongoose;

const LoyaltyTransactionSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId:   { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    type:         { type: String, enum: ['earn', 'redeem', 'adjust'], required: true },
    /** Signed — positive for earn/adjust-credit, negative for redeem/adjust-debit. */
    points:       { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    orderId:      { type: Schema.Types.ObjectId, ref: 'Order' },
    sessionId:    { type: Schema.Types.ObjectId, ref: 'TableSession' },
    note:         { type: String },
    performedBy:  {
      userId: { type: Schema.Types.ObjectId },
      name:   { type: String },
      role:   { type: String },
    },
  },
  { timestamps: true }
);

/** Fast lookup: customer txn history sorted newest-first. */
LoyaltyTransactionSchema.index({ restaurantId: 1, customerId: 1, createdAt: -1 });

/**
 * Partial-unique: one earn per (restaurantId, orderId) pair.
 * partialFilterExpression requires orderId to exist AND type to be 'earn'
 * so txns without an orderId (manual adjusts) are excluded from the index
 * and do not collide with each other or with redeem/adjust rows.
 */
LoyaltyTransactionSchema.index(
  { restaurantId: 1, orderId: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: { orderId: { $exists: true }, type: 'earn' },
  }
);

/**
 * Partial-unique: one earn per (restaurantId, sessionId) pair.
 * Same pattern as orderId above — only applies when sessionId is present AND type is 'earn'.
 */
LoyaltyTransactionSchema.index(
  { restaurantId: 1, sessionId: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: { sessionId: { $exists: true }, type: 'earn' },
  }
);

export default mongoose.models.LoyaltyTransaction ||
  mongoose.model('LoyaltyTransaction', LoyaltyTransactionSchema);
