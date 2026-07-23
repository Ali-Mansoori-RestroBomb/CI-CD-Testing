/**
 * Refresh data/stats.json from prod Mongo (READ-ONLY counts).
 * Usage: MONGODB_URI='mongodb+srv://…' npm run stats
 * Falls back to ../server/.env for MONGODB_URI if the env var is unset.
 */
import { MongoClient } from 'mongodb';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

function getUri() {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const env = readFileSync(resolve(here, '../../server/.env'), 'utf8');
  const m = env.match(/^MONGODB_URI=(.+)$/m);
  if (!m) throw new Error('MONGODB_URI not found in env or server/.env');
  return m[1].trim();
}

const client = new MongoClient(getUri());
await client.connect();
const db = client.db();
const [outletsLive, ordersProcessed, billsGenerated] = await Promise.all([
  db.collection('restaurants').countDocuments({ 'plan.isActive': true }),
  db.collection('orders').countDocuments({}),
  db.collection('orders').countDocuments({ status: { $in: ['served', 'delivered'] } }),
]);
const out = { outletsLive, ordersProcessed, billsGenerated, fetchedAt: new Date().toISOString() };
writeFileSync(resolve(here, '../data/stats.json'), JSON.stringify(out, null, 2) + '\n');
console.log('stats.json updated:', out);
await client.close();
