// server/src/models/Admin.js
import mongoose from 'mongoose';
const { Schema } = mongoose;

const AdminSchema = new Schema(
  {
    username: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true },
    displayName: { type: String, required: true },
    passwordHash: { type: String, required: true },
    role: {
      type: String,
      enum: ['root', 'support', 'sales'],
      required: true,
    },
    permissions: {
      enum: ['dashboard', 'leads', 'restaurants', 'complaints', 'alerts', 'support_queue', 'payments', 'revenue', 'admin_management', 'finder_analytics', 'content', 'content_publish'],
      type: [String],
      default: [],
    },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date, default: null },
    failedLoginAttempts: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    mustChangePassword: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
  },
  { timestamps: true }
);

export default mongoose.model('Admin', AdminSchema);
