import mongoose from 'mongoose';
import { normaliseGstin, isValidGstin, stateCodeFromGstin } from '../services/v2/purchaseTax.js';

const { Schema } = mongoose;

const SupplierSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true },
    contactName: { type: String },
    phone: { type: String },
    email: { type: String },
    items: [{ type: Schema.Types.ObjectId, ref: 'Ingredient' }],
    paymentTerms: { type: String },
    leadTimeDays: { type: Number, default: 1 },
    /** Days after the bill date a bill falls due (spec §15.2). null = no terms → never overdue. */
    paymentTermsDays: {
      type: Number, default: null, min: 0, max: 365,
      validate: { validator: (v) => v === null || Number.isInteger(v), message: 'Payment terms must be whole days from 0 to 365' },
    },
    notes: { type: String },
    isActive: { type: Boolean, default: true },

    // GST and ledger (spec 2026-10-05 §5.1). Additive: legacy screens ignore them.
    gstin: {
      type: String,
      set: (v) => (v === null || v === undefined || String(v).trim() === '' ? undefined : normaliseGstin(v)),
      validate: { validator: (v) => v === undefined || isValidGstin(v), message: 'That GSTIN is not valid' },
    },
    stateCode: { type: String, match: [/^\d{2}$/, 'State code must be 2 digits'] },
    address: { type: String, maxlength: 300 },
    openingBalance: { type: Number, default: 0 },   // ₹ owed before RestroBomb
    openingBalanceAt: { type: Date },
  },
  { timestamps: true }
);

// The state comes from the GSTIN whenever there is one — a typed stateCode that
// disagrees with the GSTIN would put the wrong tax (CGST/SGST vs IGST) on bills.
SupplierSchema.pre('validate', function setStateFromGstin(next) {
  const fromGstin = stateCodeFromGstin(this.gstin);
  if (fromGstin) this.stateCode = fromGstin;
  next();
});

SupplierSchema.index({ restaurantId: 1 });

export default mongoose.model('Supplier', SupplierSchema);
