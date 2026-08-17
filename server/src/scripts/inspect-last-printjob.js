/**
 * Read-only: decode the ESC/POS bytes actually queued for a store's last bills.
 * This is the ground truth for "what came out of the printer".
 *   node src/scripts/inspect-last-printjob.js "Benne Podi" [count]
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import PrintJob from '../models/PrintJob.js';

const key = process.argv[2];
const count = Number(process.argv[3] || 2);
const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
await mongoose.connect(uri);

const r = await Restaurant.findOne({ name: new RegExp(key, 'i') }).select('name').lean();
const jobs = await PrintJob.find({ restaurantId: r._id }).sort({ createdAt: -1 }).limit(count).lean();
console.log(`${r.name}: ${jobs.length} recent job(s)\n`);

for (const j of jobs) {
  const raw = Buffer.from(j.payloadBase64 ?? j.payload ?? '', 'base64').toString('binary');
  console.log('═'.repeat(70));
  console.log(`type=${j.type} printerKey=${j.printerKey} status=${j.status} at=${j.createdAt}`);
  console.log(`label=${j.label}  bytes=${raw.length}`);

  // Which ESC/POS control sequences are present — the QR block and the column
  // width are both invisible in plain text but obvious in the control bytes.
  const has = (re) => (re.test(raw) ? 'YES' : 'no ');
  console.log(`  GS v 0 raster image (logo/QR bitmap) : ${has(/\x1d\x76\x30/)}`);
  console.log(`  GS ( k  native QR code              : ${has(/\x1d\(k/)}`);
  console.log(`  ESC ! double-width/height           : ${has(/\x1b!/)}`);

  const text = raw.replace(/\x1b[!aEM][\s\S]/g, '').replace(/\x1d[BvV][\s\S]/g, '').replace(/\x1b@/g, '');
  const lines = text.split('\n');
  const widest = Math.max(...lines.map((l) => l.replace(/[^\x20-\x7e]/g, '').length));
  console.log(`  widest printable line               : ${widest} cols  → ${widest > 34 ? '80mm layout (48)' : '58mm layout (32)'}`);
  console.log('─'.repeat(70));
  console.log(lines.map((l) => `|${l.replace(/[^\x20-\x7e]/g, '·')}`).join('\n'));
}

await mongoose.disconnect();
