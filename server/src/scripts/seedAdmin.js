import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import Admin from '../models/Admin.js';

const username = process.env.SUPERADMIN_USERNAME || 'tableos_admin';
const password = process.env.SUPERADMIN_PASSWORD || 'change-me';

async function seed() {
  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI required');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGODB_URI);
  const passwordHash = await bcrypt.hash(password, 10);
  const doc = await Admin.findOneAndUpdate(
    { username },
    {
      $set: {
        username,
        email: process.env.SUPERADMIN_EMAIL || `${username}@restrobomb.com`,
        displayName: 'Root Admin',
        role: 'root',
        mustChangePassword: false,
        isActive: true,
      },
      $setOnInsert: {
        passwordHash,
      },
    },
    { upsert: true, new: true }
  );
  const action = doc.createdAt?.getTime() === doc.updatedAt?.getTime() ? 'created' : 'updated';
  console.log(`Root admin ${action}: ${username}`);
  await mongoose.disconnect();
  process.exit(0);
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
