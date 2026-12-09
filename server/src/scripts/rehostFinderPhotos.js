//
// Re-host finder restaurant photos from Google to our object storage (R2).
// Surgical no-clobber: writes only sources.google.photoUrlsHosted + photosHostedAt.
// Resumable (skips docs already hosted unless --force). Idempotent.
//
//   node src/scripts/rehostFinderPhotos.js --limit 20        # smoke test
//   node src/scripts/rehostFinderPhotos.js --concurrency 8   # full backfill
//
import 'dotenv/config';
import mongoose from 'mongoose';
import { putPublicObject, isR2Active, isDoActive } from '../services/storage.service.js';
import { rehostDoc, buildHostedSet } from '../services/finderPhotoRehost.js';

function parseArgs(argv) {
  const a = { limit: 0, concurrency: 8, force: false, area: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--limit') a.limit = parseInt(argv[++i], 10) || 0;
    else if (argv[i] === '--concurrency') a.concurrency = parseInt(argv[++i], 10) || 8;
    else if (argv[i] === '--force') a.force = true;
    else if (argv[i] === '--area') a.area = argv[++i];
  }
  return a;
}

async function runPool(items, n, worker) {
  let idx = 0;
  const runners = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (idx < items.length) {
      const cur = idx++;
      await worker(items[cur]);
    }
  });
  await Promise.all(runners);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!isR2Active() && !isDoActive()) {
    console.error('No object storage configured (set R2_* or DO_SPACES_*). Aborting.');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGODB_URI);
  const coll = mongoose.connection.db.collection('finderrestaurants');

  const q = { city: 'mumbai', status: 'active', 'sources.google.photoUrls.0': { $exists: true } };
  if (!args.force) q['sources.google.photosHostedAt'] = { $exists: false };
  if (args.area) q.area = args.area;

  const docs = await coll.find(q, {
    projection: { finderSlug: 1, 'sources.google.photoUrls': 1 },
  }).limit(args.limit || 0).toArray();

  console.log(`[rehost] ${docs.length} docs to process (concurrency=${args.concurrency}, force=${args.force})`);
  let okDocs = 0, photos = 0, zeroDocs = 0;

  await runPool(docs, args.concurrency, async (doc) => {
    const hosted = await rehostDoc(doc, { fetchImpl: fetch, putImpl: putPublicObject });
    if (hosted.length) {
      await coll.updateOne({ _id: doc._id }, { $set: buildHostedSet(hosted, new Date()) });
      okDocs++; photos += hosted.length;
    } else {
      zeroDocs++;
    }
    if ((okDocs + zeroDocs) % 200 === 0) {
      console.log(`[rehost] ${okDocs + zeroDocs}/${docs.length} (photos=${photos})`);
    }
  });

  console.log(`[rehost] DONE: ${okDocs} docs hosted, ${photos} photos, ${zeroDocs} docs with 0 successes`);
  await mongoose.disconnect();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
