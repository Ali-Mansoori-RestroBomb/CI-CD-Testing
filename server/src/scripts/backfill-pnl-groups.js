import 'dotenv/config';
import mongoose from 'mongoose';
import ExpenseCategory, { PNL_GROUP_DEFAULTS } from '../models/ExpenseCategory.js';

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  let updated = 0;
  // 1. Seed-name categories get their canonical group.
  for (const [name, group] of Object.entries(PNL_GROUP_DEFAULTS)) {
    const r = await ExpenseCategory.updateMany(
      { name, pnlGroup: { $exists: false } },
      { $set: { pnlGroup: group } }
    );
    updated += r.modifiedCount || 0;
  }
  // 2. Everything else without a group → operating.
  const rest = await ExpenseCategory.updateMany(
    { pnlGroup: { $exists: false } },
    { $set: { pnlGroup: 'operating' } }
  );
  updated += rest.modifiedCount || 0;
  console.log(`Backfilled pnlGroup on ${updated} categories.`);
  await mongoose.disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
