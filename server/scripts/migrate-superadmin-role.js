// server/scripts/migrate-superadmin-role.js
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

import mongoose from 'mongoose';

await mongoose.connect(process.env.MONGODB_URI);

const Admin = mongoose.model('Admin', new mongoose.Schema({}, { strict: false }));

// Migrate role: 'superadmin' → 'root'
const result = await Admin.updateMany(
  { role: 'superadmin' },
  { $set: { role: 'root' } }
);
console.log(`Migrated ${result.modifiedCount} admin(s) from superadmin → root`);

// Fill required fields for existing admins that lack them
const admins = await Admin.find({ email: { $exists: false } });
for (const admin of admins) {
  await Admin.updateOne(
    { _id: admin._id },
    {
      $set: {
        email: `${admin.username}@restrobomb.com`,
        displayName: admin.username,
        isActive: true,
        mustChangePassword: false,  // existing admins don't need to reset
      }
    }
  );
  console.log(`Patched existing admin: ${admin.username}`);
}

await mongoose.disconnect();
console.log('Migration complete');
