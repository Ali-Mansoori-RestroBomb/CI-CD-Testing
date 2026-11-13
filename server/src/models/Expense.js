import mongoose from 'mongoose';

const { Schema } = mongoose;

const ExpenseSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    type: { type: String, enum: ['expense', 'withdrawal', 'deposit'], required: true },
    amount: { type: Number, required: true, min: [0.01, 'amount must be greater than 0'] },
    occurredAt: { type: Date, default: Date.now },

    category: { type: Schema.Types.ObjectId, ref: 'ExpenseCategory', default: null },
    subCategory: { type: String, trim: true, default: '' },

    paymentMode: { type: String, enum: ['cash', 'upi', 'card', 'bank', 'credit'], required: true },
    // Which cash pool a CASH expense was paid from. 'reserve' = paid from the accumulated
    // overall cash-in-hand (today's drawer was short) → excluded from the daily drawer's
    // expected cash so the till still tallies, but still reduces the cumulative Total cash in
    // hand. Only meaningful when paymentMode === 'cash'.
    cashSource: { type: String, enum: ['drawer', 'reserve'], default: 'drawer' },
    paidTo: { type: String, trim: true, default: '' },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },
    // v2 receive writes v2 PO ids here; legacy receive writes legacy ids — nothing populates it.
    poId: { type: Schema.Types.ObjectId, ref: 'PurchaseOrderV2', default: null },

    spentBy: {
      staffId: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
      name: { type: String, default: '' },
    },
    recordedBy: {
      userId: { type: Schema.Types.ObjectId, default: null },
      name: { type: String, default: '' },
      role: { type: String, default: '' },
    },
    approval: {
      status: { type: String, enum: ['approved', 'pending', 'rejected'], default: 'approved' },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      note: { type: String, default: '' },
    },
    notes: { type: String, default: '' },
    receiptUrl: { type: String, default: '' },

    // When present, this expense is a stock purchase: each line was also added to
    // inventory (StockLog referenceType 'expense', reversed on void). Empty for a
    // plain cash expense.
    inventoryItems: {
      type: [{
        _id: false,
        ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
        name: { type: String, default: '' },
        quantity: { type: Number, required: true, min: 0 },
        unit: { type: String, default: '' },
        amount: { type: Number, required: true, min: 0 },
      }],
      default: undefined,
    },

    // Credit bill state (paymentMode 'credit', type 'expense'). SERVER-MAINTAINED ONLY by
    // services/supplierCredit/supplierCredit.service.js from live SupplierPayment
    // allocations — never accepted from a request. Absent = unpaid.
    credit: {
      type: {
        _id: false,
        paidAmount: { type: Number, default: 0 },
        status: { type: String, enum: ['unpaid', 'part_paid', 'paid'], default: 'unpaid' },
      },
      default: undefined,
    },

    /**
     * Which supplier bills this payment is meant for (spec §15.2). A
     * preference, not a balance: the ledger caps each at what the bill still
     * owes and pools the rest.
     */
    invoiceAllocations: {
      type: [{
        _id: false,
        invoiceId: { type: Schema.Types.ObjectId, ref: 'SupplierInvoice', required: true },
        amount: { type: Number, required: true, min: [0.01, 'Allocation must be above 0'] },
      }],
      default: [],
    },

    // In-place corrections (wrong date/amount at entry) — audit trail, newest last.
    editHistory: {
      type: [{
        _id: false,
        at: { type: Date, required: true },
        by: { type: Schema.Types.ObjectId, default: null },
        byName: { type: String, default: '' },
        changes: [{ _id: false, field: String, from: String, to: String }],
      }],
      default: undefined,
    },

    // Set when this expense was created by marking a UtilityBill occurrence paid.
    billOccurrenceId: { type: Schema.Types.ObjectId, default: null },

    voided: {
      isVoided: { type: Boolean, default: false },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      reason: { type: String, default: '' },
    },
  },
  { timestamps: true }
);

ExpenseSchema.index({ restaurantId: 1, occurredAt: -1 });
ExpenseSchema.index({ restaurantId: 1, 'approval.status': 1 });
ExpenseSchema.index({ restaurantId: 1, type: 1, paymentMode: 1 });
// Only rows a bill payment made carry an ObjectId here (the field defaults to null,
// which `sparse` would still index) — partial keeps the index to those rows.
// A query must state `$type: 'objectId'` on the field to use it (plain equality
// does not; see expenseOfClaim in services/bills/billPay.service.js).
ExpenseSchema.index({ billOccurrenceId: 1 }, { partialFilterExpression: { billOccurrenceId: { $type: 'objectId' } } });
ExpenseSchema.index({ restaurantId: 1, paymentMode: 1, supplierId: 1, occurredAt: 1 });

export default mongoose.model('Expense', ExpenseSchema);
