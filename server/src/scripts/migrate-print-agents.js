import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

/**
 * One-time migration of Restaurant.printAgentToken (single field) into
 * Restaurant.printAgents[] (multi-device array). Idempotent — restaurants
 * whose printAgents[] already contains the token are skipped.
 *
 * Safety: not safe for concurrent execution. Two operators running this
 * simultaneously against the same restaurant can both read before either
 * writes, both fail the `alreadyHas` check, and both push duplicates.
 * Run once, from a single process.
 *
 * @returns {Promise<{ migrated: number }>}
 */
export async function runMigration() {
  const cursor = Restaurant.collection.find({
    printAgentToken: { $exists: true, $nin: [null, ''] },
  });
  let migrated = 0;
  for await (const r of cursor) {
    const token = r.printAgentToken;
    const alreadyHas = (r.printAgents || []).some((a) => a.token === token);
    if (alreadyHas) continue;
    await Restaurant.collection.updateOne(
      { _id: r._id },
      {
        $push: {
          printAgents: {
            token,
            platform: 'windows',
            deviceLabel: 'Migrated EXE',
            createdAt: new Date(),
            lastSeenAt: r.printAgentStatus?.lastSeenAt || null,
            agentId: r.printAgentStatus?.agentId || null,
            version: r.printAgentStatus?.version || null,
            // `??` (not `||`) preserves an explicitly-empty array `[]` — that's a valid
            // state meaning "agent registered with zero printer keys".
            printerKeys: r.printAgentStatus?.printerKeys ?? undefined,
          },
        },
      }
    );
    migrated++;
  }
  return { migrated };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI required');
    process.exit(1);
  }
  await mongoose.connect(uri);
  const result = await runMigration();
  console.log('Migration complete:', JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}
