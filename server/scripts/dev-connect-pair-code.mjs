/**
 * Local-dev helper: print a Connect pairing code for the Chrome extension.
 * The dashboard has no "pair extension" button yet (deferred), so this mints an
 * owner session for a restaurant in your local Mongo, accepts consent, and calls
 * the real pair/start on the running server. Prints a 6-char code for the popup.
 *
 * Run from server/:  node scripts/dev-connect-pair-code.mjs [--name "Name"]
 * Prereq: server running on :8000, Mongo up.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';

const SERVER = process.env.CONNECT_DEV_SERVER || 'http://localhost:8000';
const argv = process.argv;
const nameArg = argv.includes('--name') ? argv[argv.indexOf('--name') + 1] : null;

if (!process.env.MONGODB_URI || !process.env.JWT_SECRET) {
  console.error('Missing MONGODB_URI / JWT_SECRET in server/.env'); process.exit(1);
}

const Restaurant = mongoose.model('R', new mongoose.Schema({}, { strict: false, collection: 'restaurants' }));
const Session = mongoose.model('S', new mongoose.Schema({}, { strict: false, collection: 'sessions' }));

await mongoose.connect(process.env.MONGODB_URI);
const r = nameArg
  ? await Restaurant.findOne({ name: new RegExp(nameArg, 'i') }).lean()
  : await Restaurant.findOne().sort({ _id: 1 }).lean();
if (!r) { console.error('No restaurant in local Mongo — create one in the dashboard first.'); process.exit(1); }
const rid = String(r._id);
console.log(`Using restaurant: "${r.name}" (${rid})`);

const token = jwt.sign({ id: rid, email: r.owner?.email || 'dev@local', role: 'owner', restaurantId: rid },
  process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1d' });
const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
await Session.create({ userId: r._id, userModel: 'Restaurant', restaurantId: r._id, tokenHash, isRevoked: false, createdAt: new Date() });

const api = (p, opts = {}) => fetch(`${SERVER}/api/v1${p}`, {
  ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) },
}).then(async (res) => ({ status: res.status, body: await res.json().catch(() => ({})) }));

await api('/connect/consent', { method: 'POST', body: JSON.stringify({ type: 'dpa', version: 'v0.1' }) });
await api('/connect/consent', { method: 'POST', body: JSON.stringify({ type: 'minor_attestation', version: 'v0.1' }) });
const pair = await api('/restaurants/me/connect-agent/pair/start', { method: 'POST' });
if (pair.status !== 200) { console.error('pair/start failed:', pair.status, pair.body); process.exit(1); }

console.log('\n──────────────────────────────────────────');
console.log(`  PAIRING CODE:  ${pair.body.shortCode}`);
console.log(`  expires ${new Date(pair.body.expiresAt).toLocaleTimeString()}`);
console.log('──────────────────────────────────────────');
console.log('Type that code into the extension popup → Pair screen.');
console.log(`\nOwner bearer token (curl/manual testing, 1-day):\n${token}\n`);
await mongoose.disconnect(); process.exit(0);
