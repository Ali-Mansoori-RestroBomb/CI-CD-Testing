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
  const existing = await Admin.findOne({ username });
  if (existing) {
    console.log('Superadmin already exists:', username);
    await mongoose.disconnect();
    process.exit(0);
  }
  const passwordHash = await bcrypt.hash(password, 10);
  await Admin.create({ username, passwordHash, role: 'superadmin' });
  console.log('Superadmin created:', username);
  await mongoose.disconnect();
  process.exit(0);
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
