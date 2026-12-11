import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const MAPPING = {
  lan: 'agent',
  usb: 'agent',
  local: 'agent',
  network: 'browser_print',
  browser: 'bluetooth',
};

/**
 * One-time migration of Restaurant.settings.printerType from the legacy enum
 * (none/local/network/lan/usb/browser) to the simplified enum
 * (none/agent/bluetooth/browser_print).
 *
 * Sets dismissedFlags.printerModeMigration=false so the dashboard shows a
 * one-time banner. Idempotent — re-running on a clean DB is a no-op.
 *
 * @returns {Promise<{migrated: number, byMapping: Record<string, number>}>}
 */
export async function runMigration() {
  const byMapping = Object.fromEntries(Object.keys(MAPPING).map((k) => [k, 0]));
  let migrated = 0;

  for (const [from, to] of Object.entries(MAPPING)) {
    const result = await Restaurant.collection.updateMany(
      { 'settings.printerType': from },
      {
        $set: {
          'settings.printerType': to,
          'dismissedFlags.printerModeMigration': false,
        },
      }
    );
    byMapping[from] = result.modifiedCount;
    migrated += result.modifiedCount;
  }

  return { migrated, byMapping };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(uri);
  const result = await runMigration();
  console.log('Migration complete:', JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}
