import mongoose from 'mongoose';

/**
 * A reserved, disjoint range of order / token / invoice numbers handed to one
 * device so it can mint GST-safe sequential numbers while offline without
 * colliding with online activity. Ranges are reserved on the cloud (never
 * reissued); online generators skip past active leases.
 */
const rangeSchema = new mongoose.Schema({ start: Number, end: Number }, { _id: false });

const schema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  leaseId: { type: String, required: true, unique: true },
  deviceId: { type: String, default: '' },
  orderNumber: { type: rangeSchema, default: null },   // suffix range, e.g. { start: 501, end: 700 }
  tokenNumber: { type: rangeSchema, default: null },
  invoiceNumber: { type: rangeSchema, default: null },  // dine-in GST invoice range
  status: { type: String, enum: ['active', 'exhausted', 'released'], default: 'active' },
  issuedAt: { type: Date, default: Date.now },
  expiresAt: { type: Date },
}, { timestamps: true });

schema.index({ restaurantId: 1, status: 1 });

export default mongoose.models.NumberLease || mongoose.model('NumberLease', schema);
