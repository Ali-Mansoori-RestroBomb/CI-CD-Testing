import mongoose from 'mongoose';
import { WASTE_REASONS } from '../../services/v2/wasteReason.js';

const { Schema } = mongoose;

/**
 * StockLog (v2) — the append-only ledger. Sum of `quantity` for an
 * ingredient IS that ingredient's stock; see stockLedger.service.js.
 *
 * The five type names are deliberately unchanged from v1: they are already
 * printed as Stock Report columns (Purchased · Consumed · Wasted ·
 * Adjusted · Produced). Renaming them would break a report people read.
 */
const StockLogSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', required: true },
    type: {
      type: String,
      enum: ['purchase', 'consumption', 'waste', 'adjustment', 'production'],
      required: true,
    },
    /** Signed. Negative for consumption and waste, positive for purchase and production. */
    quantity: { type: Number, required: true },
    unit: { type: String },
    referenceType: {
      type: String,
      enum: [
        // `reconcile` is an Edit-panel correction to an order that was already
        // punched: a qty change or an added/removed line. It is deliberately
        // separate from `order` so a stock report can tell "what was sold" from
        // "what was corrected afterwards" — and because applyStockChange
        // validates every row before writing, a value missing from this list is
        // not a mislabelled row but a thrown ValidationError that loses the edit.
        'order', 'order_cancel', 'reconcile', 'purchase_order', 'preparation',
        'waste_log', 'stock_take', 'manual', 'daily_stock', 'expense',
        'expense_void', 'opening_balance', 'migration',
        'supplier_invoice', 'supplier_invoice_void',
      ],
    },
    referenceId: { type: Schema.Types.ObjectId },
    note: { type: String, maxlength: 500 },
    /**
     * Price per stock unit at the moment of the move, before yield. Stamped by
     * applyStockChange. Absent on rows written before Slice 7 and on migrated
     * rows — readers fall back (services/v2/ingredientCost.js costsAt).
     * No default: absence must stay distinguishable from a real 0.
     */
    unitCost: { type: Number, min: 0 },
    /** Waste rows only. Absent on older rows — see parseWasteReason. */
    reason: { type: String, enum: WASTE_REASONS },
    performedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    /** _id of the legacy stocklogs row this was copied from. Migration idempotency. */
    // No `default: null` — an explicit BSON null counts as present, which would
    // neutralise the sparse index below. Unset must mean genuinely absent.
    legacyId: { type: Schema.Types.ObjectId },
    /**
     * The legacy row's own `referenceType`, carried across migration. Every
     * migrated row's top-level `referenceType` is deliberately flattened to
     * `'migration'` (idempotency and rollback key off that — do not change
     * it), so without this a migrated `order_cancel` give-back is
     * indistinguishable from a migrated sale and reports/COGS overstate
     * Sold/theoretical cost for any pre-cutover window. Absent when the
     * legacy row itself had no referenceType, or on a row that was never
     * migrated. Enum matches the legacy StockLog referenceType field exactly
     * (server/src/models/StockLog.js) — it is a different, smaller list than
     * this schema's own `referenceType` above.
     */
    legacyReferenceType: {
      type: String,
      enum: [
        'order', 'order_cancel', 'purchase_order', 'preparation', 'waste_log',
        'stock_take', 'manual', 'daily_stock', 'expense', 'expense_void',
      ],
    },
  },
  { timestamps: true },
);

StockLogSchema.index({ restaurantId: 1, createdAt: -1 });
StockLogSchema.index({ restaurantId: 1, ingredientId: 1, createdAt: -1 });
StockLogSchema.index({ restaurantId: 1, legacyId: 1 }, { sparse: true });

// An ingredient has exactly one opening balance, by definition. Enforcing that
// here rather than in application logic closes the check-then-act window in the
// migration's repair path: a concurrent second repair fails on duplicate key
// before applyStockChange reaches the stock write, so stock cannot double.
StockLogSchema.index(
  { ingredientId: 1 },
  { unique: true, partialFilterExpression: { referenceType: 'opening_balance' } },
);

export default mongoose.model('StockLogV2', StockLogSchema, 'stocklogs_v2');
