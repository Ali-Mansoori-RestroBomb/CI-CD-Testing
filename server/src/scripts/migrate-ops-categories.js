/**
 * Pre-migration a task carried `phase: 'opening'|'during'|'closing'`. Now it
 * carries `category`, a key into its process's own `categories[]`.
 *
 * The three defaults deliberately reuse the old enum's values as their keys,
 * so this is a rename plus a seed — no value mapping table, nothing to get
 * wrong. Idempotent: a document that already has `categories` is skipped.
 *
 *   node src/scripts/migrate-ops-categories.js            # against MONGODB_URI
 *   USE_DEV_DB=1 node src/scripts/migrate-ops-categories.js
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { DEFAULT_CATEGORIES } from '../services/opsCategory.service.js';

const LABEL_FOR = Object.fromEntries(DEFAULT_CATEGORIES.map((c) => [c.key, c.label]));

export async function migrate() {
  const db = mongoose.connection.db;
  let processes = 0;
  let runs = 0;

  for await (const p of db.collection('opsprocesses').find({ categories: { $exists: false } })) {
    const tasks = (p.tasks || []).map(({ phase, ...rest }) => ({
      ...rest,
      category: LABEL_FOR[phase] ? phase : 'during',
    }));
    await db.collection('opsprocesses').updateOne(
      { _id: p._id },
      { $set: { categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })), tasks } },
    );
    processes += 1;
  }

  for await (const r of db.collection('opsruns').find({ 'entries.categoryLabel': { $exists: false } })) {
    const entries = (r.entries || []).map(({ phase, ...rest }) => {
      const key = LABEL_FOR[phase] ? phase : rest.category || 'during';
      return { ...rest, category: key, categoryLabel: rest.categoryLabel || LABEL_FOR[key] || key };
    });
    await db.collection('opsruns').updateOne({ _id: r._id }, { $set: { entries } });
    runs += 1;
  }

  return { processes, runs };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
  await mongoose.connect(uri);
  console.log(`db: ${mongoose.connection.name}`);
  const res = await migrate();
  console.log(`migrated ${res.processes} process(es), ${res.runs} run(s)`);
  await mongoose.disconnect();
}
