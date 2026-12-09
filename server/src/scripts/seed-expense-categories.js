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
  let updated = 0;
  for (const cat of DEFAULT_EXPENSE_CATEGORIES) {
    // $set (not $setOnInsert) for the canonical P&L mapping so re-running the seed
    // self-heals categories seeded before pnlGroup existed / was mapped. These are
    // GLOBAL defaults (restaurantId:null) which users can't edit, so forcing the
    // documented kind/pnlGroup is safe and keeps every store's P&L bucketing correct.
    const res = await ExpenseCategory.updateOne(
      { restaurantId: null, name: cat.name },
      {
        $set: { kind: cat.kind, pnlGroup: cat.pnlGroup },
        $setOnInsert: { restaurantId: null, isDefault: true, archived: false },
      },
      { upsert: true }
    );
    if (res.upsertedCount) inserted += 1;
    else if (res.modifiedCount) updated += 1;
  }
  return { total: DEFAULT_EXPENSE_CATEGORIES.length, inserted, updated };
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI not set'); process.exit(1); }
  mongoose
    .connect(uri)
    .then(seedGlobalExpenseCategories)
    .then((r) => { console.log(`Seeded expense categories: ${r.inserted} new, ${r.updated} updated, of ${r.total}`); return mongoose.disconnect(); })
    .then(() => process.exit(0))
    .catch((e) => { console.error(e); process.exit(1); });
}
