import mongoose from 'mongoose';

const ConnectAuditLogSchema = new mongoose.Schema({
  timestamp: { type: Date, default: Date.now, required: true },
  restaurantId: { type: mongoose.Schema.Types.ObjectId, index: true },
  actorType: { type: String, enum: ['user', 'system', 'brain', 'cron'], required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId },
  action: { type: String, required: true },
  targetEntity: String,
  targetCount: Number,
  ip: String,
  userAgent: String,
  metadata: mongoose.Schema.Types.Mixed,
}, { collection: 'connect_auditlogs' });

ConnectAuditLogSchema.index({ timestamp: 1 }, { expireAfterSeconds: 400 * 24 * 60 * 60 });
ConnectAuditLogSchema.index({ restaurantId: 1, timestamp: -1 });

export default mongoose.model('ConnectAuditLog', ConnectAuditLogSchema);
