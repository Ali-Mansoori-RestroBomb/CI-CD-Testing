import mongoose from 'mongoose';

const { Schema } = mongoose;

const AdminSchema = new Schema(
  {
    username: { type: String, required: true, unique: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['superadmin'], default: 'superadmin' },
  },
  { timestamps: true }
);

export default mongoose.model('Admin', AdminSchema);
