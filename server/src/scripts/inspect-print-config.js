/**
 * Read-only dump of everything that decides what a store's bill looks like.
 *   node src/scripts/inspect-print-config.js "Benne Podi"
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const key = process.argv[2];
const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
await mongoose.connect(uri);

const r = await Restaurant.findOne({ name: new RegExp(key, 'i') }).lean();
if (!r) { console.log('no match'); await mongoose.disconnect(); process.exit(0); }

const s = r.settings || {};
console.log(`db:${mongoose.connection.name}  ${r.name}  ${r._id}`);
console.log('\n-- print mode --');
console.log('  printerType :', JSON.stringify(s.printerType));
console.log('  paperWidth  :', JSON.stringify(s.paperWidth), `(${typeof s.paperWidth})`);
console.log('  printAgents :', (r.printAgents || []).map((a) => `${a.deviceLabel}/${a.platform} v${a.version} keys=[${(a.printerKeys || []).join(',')}] seen=${a.lastSeenAt}`).join(' | ') || 'none');

console.log('\n-- header fields the builder reads --');
for (const f of ['name', 'legalName', 'gstin', 'address', 'addressLine2', 'city', 'state', 'pincode']) {
  console.log(`  ${f.padEnd(12)}:`, JSON.stringify(r[f]));
}
console.log('  owner.phone :', JSON.stringify(r.owner?.phone));

console.log('\n-- upi --');
console.log('  paymentConfig.upiId        :', JSON.stringify(r.paymentConfig?.upiId));
console.log('  paymentConfig.upiQrImageUrl:', JSON.stringify(r.paymentConfig?.upiQrImageUrl));

console.log('\n-- billLayout (Receipt designer) --');
console.log(JSON.stringify(s.billLayout ?? null, null, 2));

await mongoose.disconnect();
