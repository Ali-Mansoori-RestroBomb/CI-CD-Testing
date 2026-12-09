// One-time cleanup: fix Kebabji bills whose rounds got split across counter/dine_in
// after a table transfer (before the transferSession re-tag fix). Scoped to Kebabji.
// Run:  cd server && node fix-kebabji-mixed-bills.mjs
import 'dotenv/config';
import mongoose from 'mongoose';

await mongoose.connect(process.env.MONGODB_URI);
const db = mongoose.connection.db;
const rid = new mongoose.Types.ObjectId('6a3384107461c4c3d8ec6f58'); // KEBABJI

const mixed = await db.collection('orders').aggregate([
  { $match: { restaurantId: rid, sessionId: { $ne: null }, tableType: { $ne: null } } },
  { $group: { _id: '$sessionId', types: { $addToSet: '$tableType' } } },
  { $match: { $expr: { $gt: [{ $size: '$types' }, 1] } } },
]).toArray();

console.log(`KEBABJI mixed-tableType sessions: ${mixed.length}`);
for (const m of mixed) {
  const session = await db.collection('tablesessions').findOne({ _id: m._id });
  const table = session?.tableId ? await db.collection('tables').findOne({ _id: session.tableId }) : null;
  const tt = table?.tableType || 'dine_in';
  const isCounter = tt === 'counter';
  const set = { tableType: tt, orderType: isCounter ? 'counter' : 'dine_in', ...(isCounter ? {} : { isTakeaway: false }) };
  const before = await db.collection('orders').find({ restaurantId: rid, sessionId: m._id }).project({ orderNumber: 1, tableType: 1 }).toArray();
  console.log(`\nsess ${String(m._id).slice(-6)} → T${table?.tableNumber}(${tt}) | before: ${before.map((o) => `${o.orderNumber}:${o.tableType}`).join(', ')}`);
  const r = await db.collection('orders').updateMany({ restaurantId: rid, sessionId: m._id }, { $set: set });
  console.log(`  → set tableType=${tt}, orderType=${set.orderType}; modified ${r.modifiedCount}`);
}
await mongoose.disconnect();
console.log('\nDone.');
