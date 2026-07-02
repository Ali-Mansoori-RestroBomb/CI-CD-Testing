import mongoose from 'mongoose';

const { Schema } = mongoose;

export const PNL_GROUP_DEFAULTS = {
  'Rent': 'operating',
  'Salary / Wages': 'labour',
  'Raw Material / Purchase': 'cogs',
  'Vegetables & Fruits': 'cogs',
  'Dairy / Milk': 'cogs',
  'Bakery / Bread': 'cogs',
  'Groceries / Kirana': 'cogs',
  'Meat / Poultry / Eggs': 'cogs',
  'Beverages': 'cogs',
  'Utilities': 'operating',
  'Delivery Commission': 'operating',
  'Repairs & Maintenance': 'operating',
  'Marketing': 'operating',
  'Packaging': 'operating',
  'Petty Cash / Miscellaneous': 'operating',
  'Owner Withdrawal / Drawings': 'excluded',
  'Bank Deposit': 'excluded',
};

const ExpenseCategorySchema = new Schema(
  {
    // null restaurantId = global seed shared by all restaurants
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null, index: true },
    name: { type: String, required: true, trim: true },
    kind: { type: String, enum: ['expense', 'withdrawal'], required: true },
    pnlGroup: {
      type: String,
      enum: ['cogs', 'labour', 'operating', 'excluded'],
      default: 'operating',
    },
    isDefault: { type: Boolean, default: false },
    archived: { type: Boolean, default: false },
  },
  { timestamps: true }
);

ExpenseCategorySchema.index({ restaurantId: 1, name: 1 }, { unique: true });

// Seeded once as global rows (restaurantId: null, isDefault: true).
export const DEFAULT_EXPENSE_CATEGORIES = [
  { name: 'Rent', kind: 'expense', pnlGroup: PNL_GROUP_DEFAULTS['Rent'] },
  { name: 'Salary / Wages', kind: 'expense', pnlGroup: PNL_GROUP_DEFAULTS['Salary / Wages'] },
  { name: 'Raw Material / Purchase', kind: 'expense', pnlGroup: PNL_GROUP_DEFAULTS['Raw Material / Purchase'] },
  { name: 'Vegetables & Fruits', kind: 'expense', pnlGroup: 'cogs' },
  { name: 'Dairy / Milk', kind: 'expense', pnlGroup: 'cogs' },
  { name: 'Bakery / Bread', kind: 'expense', pnlGroup: 'cogs' },
  { name: 'Groceries / Kirana', kind: 'expense', pnlGroup: 'cogs' },
  { name: 'Meat / Poultry / Eggs', kind: 'expense', pnlGroup: 'cogs' },
  { name: 'Beverages', kind: 'expense', pnlGroup: 'cogs' },
  { name: 'Utilities', kind: 'expense', pnlGroup: PNL_GROUP_DEFAULTS['Utilities'] },
  { name: 'Delivery Commission', kind: 'expense', pnlGroup: PNL_GROUP_DEFAULTS['Delivery Commission'] },
  { name: 'Repairs & Maintenance', kind: 'expense', pnlGroup: PNL_GROUP_DEFAULTS['Repairs & Maintenance'] },
  { name: 'Marketing', kind: 'expense', pnlGroup: PNL_GROUP_DEFAULTS['Marketing'] },
  { name: 'Packaging', kind: 'expense', pnlGroup: PNL_GROUP_DEFAULTS['Packaging'] },
  { name: 'Petty Cash / Miscellaneous', kind: 'expense', pnlGroup: PNL_GROUP_DEFAULTS['Petty Cash / Miscellaneous'] },
  { name: 'Owner Withdrawal / Drawings', kind: 'withdrawal', pnlGroup: PNL_GROUP_DEFAULTS['Owner Withdrawal / Drawings'] },
  { name: 'Bank Deposit', kind: 'withdrawal', pnlGroup: PNL_GROUP_DEFAULTS['Bank Deposit'] },
];

export default mongoose.model('ExpenseCategory', ExpenseCategorySchema);
