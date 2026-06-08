/**
 * Idempotent seeder for global default expense categories (restaurantId: null).
 * Safe to run repeatedly. Importable as seedGlobalExpenseCategories() for tests/boot.
 *
 * Run once after deploy:  cd server && node src/scripts/seed-expense-categories.js
 */
import mongoose from 'mongoose';
import ExpenseCategory, { DEFAULT_EXPENSE_CATEGORIES } from '../models/ExpenseCategory.js';

export async function seedGlobalExpenseCategories() {
  let inserted = 0;
  for (const cat of DEFAULT_EXPENSE_CATEGORIES) {
    const res = await ExpenseCategory.updateOne(
      { restaurantId: null, name: cat.name },
      { $setOnInsert: { ...cat, restaurantId: null, isDefault: true, archived: false } },
      { upsert: true }
    );
    if (res.upsertedCount) inserted += 1;
  }
  return { total: DEFAULT_EXPENSE_CATEGORIES.length, inserted };
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI not set'); process.exit(1); }
  mongoose
    .connect(uri)
    .then(seedGlobalExpenseCategories)
    .then((r) => { console.log(`Seeded expense categories: ${r.inserted} new of ${r.total}`); return mongoose.disconnect(); })
    .then(() => process.exit(0))
    .catch((e) => { console.error(e); process.exit(1); });
}
