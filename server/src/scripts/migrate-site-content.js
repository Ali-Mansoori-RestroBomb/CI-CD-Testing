/**
 * Upgrade every SitePage's content to its schema's current version.
 *
 *   cd server && node src/scripts/migrate-site-content.js
 *
 * Run on deploy whenever a schema in src/cms/pure/schemas/ bumps `version`,
 * before the next site build: the website's prebuild refuses content whose
 * schemaVersion does not match its schema, and the editor refuses to edit it.
 * Safe to run when nothing changed.
 */

// First import: loads server/.env before anything reads process.env.
import './loadServerEnv.js';

import mongoose from 'mongoose';
import { migrateAllPages } from '../services/sitePage.service.js';

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    const { migrated, skipped } = await migrateAllPages();
    const list = migrated.length ? `: ${migrated.join(', ')}` : '';
    console.log(`[migrate-site-content] migrated ${migrated.length} page(s)${list}; ${skipped} page(s) have no content schema yet`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(`[migrate-site-content] ${err.message}`);
  process.exit(1);
});
