import mongoose from 'mongoose';

const { Schema } = mongoose;

const ExpenseCategorySchema = new Schema(
  {
    // null restaurantId = global seed shared by all restaurants
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null, index: true },
    name: { type: String, required: true, trim: true },
    kind: { type: String, enum: ['expense', 'withdrawal'], required: true },
    isDefault: { type: Boolean, default: false },
    archived: { type: Boolean, default: false },
  },
  { timestamps: true }
);

ExpenseCategorySchema.index({ restaurantId: 1, name: 1 }, { unique: true });

// Seeded once as global rows (restaurantId: null, isDefault: true).
export const DEFAULT_EXPENSE_CATEGORIES = [
  { name: 'Rent', kind: 'expense' },
  { name: 'Salary / Wages', kind: 'expense' },
  { name: 'Raw Material / Purchase', kind: 'expense' },
  { name: 'Utilities', kind: 'expense' },
  { name: 'Delivery Commission', kind: 'expense' },
  { name: 'Repairs & Maintenance', kind: 'expense' },
  { name: 'Marketing', kind: 'expense' },
  { name: 'Packaging', kind: 'expense' },
  { name: 'Petty Cash / Miscellaneous', kind: 'expense' },
  { name: 'Owner Withdrawal / Drawings', kind: 'withdrawal' },
  { name: 'Bank Deposit', kind: 'withdrawal' },
];

export default mongoose.model('ExpenseCategory', ExpenseCategorySchema);
