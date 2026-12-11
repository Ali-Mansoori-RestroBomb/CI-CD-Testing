import mongoose from 'mongoose';
const { Schema } = mongoose;

const AuditLogSchema = new Schema({
  adminId: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
  adminName: { type: String, required: true },
  role: { type: String, required: true },
  action: { type: String, required: true },
  category: {
    type: String,
    enum: ['auth', 'restaurant', 'financial', 'support', 'sales', 'communication', 'config', 'admin'],
    required: true,
  },
  targetType: {
    type: String,
    enum: ['restaurant', 'complaint', 'ticket', 'lead', 'payment', 'admin', 'config', 'message', 'broadcast'],
    default: null,
  },
  targetId: { type: Schema.Types.ObjectId, default: null },
  targetLabel: { type: String, default: null },
  details: {
    before: { type: Schema.Types.Mixed, default: null },
    after: { type: Schema.Types.Mixed, default: null },
  },
  ip: { type: String, default: '' },
  userAgent: { type: String, default: '' },
  timestamp: { type: Date, default: Date.now },
});

AuditLogSchema.index({ timestamp: -1 });
AuditLogSchema.index({ adminId: 1, timestamp: -1 });
AuditLogSchema.index({ targetId: 1 });
AuditLogSchema.index({ timestamp: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });

export default mongoose.model('AuditLog', AuditLogSchema);
