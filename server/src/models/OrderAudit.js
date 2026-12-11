import mongoose from 'mongoose';
const { Schema } = mongoose;

const OrderAuditSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, required: true, index: true },
  orderId: { type: Schema.Types.ObjectId, required: true },
  orderNumber: { type: String, default: '' },
  action: {
    type: String,
    enum: ['reconcile', 'settle', 'void_item', 'cancel', 'assign_rider', 'unassign_rider', 'dispatch', 'status_change', 'transfer'],
    required: true,
  },
  performedBy: {
    id: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, default: 'Staff' },
    role: { type: String, default: '' },
  },
  changes: [{ field: String, from: Schema.Types.Mixed, to: Schema.Types.Mixed, _id: false }],
  note: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
});
OrderAuditSchema.index({ orderId: 1, createdAt: -1 });
OrderAuditSchema.index({ restaurantId: 1, createdAt: -1 });

export default mongoose.model('OrderAudit', OrderAuditSchema);
