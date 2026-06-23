import mongoose from 'mongoose';

const { Schema } = mongoose;

function normalizePhone(phone) {
  if (phone == null || typeof phone !== 'string') return '';
  return phone.replace(/\D/g, '');
}

const CustomerSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    phone: { type: String, required: true },
    name: { type: String, default: '' },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
    orderCount: { type: Number, default: 0 },
    lastOrderAt: { type: Date },
    lastOrderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    totalSpend: { type: Number, default: 0 },
    loyaltyPoints: { type: Number, default: 0 },
    tags: { type: [String], default: [] },
    notes: [
      {
        body: { type: String, required: true },
        addedBy: { type: Schema.Types.ObjectId, ref: 'Staff' },
        addedByName: { type: String },
        timestamp: { type: Date, default: Date.now },
      },
    ],
    /** Connect: origin of this row — 'native' (PWA/POS) or imported from a third-party POS. */
    dataOrigin: {
      kind: { type: String, enum: ['native', 'petpooja', 'tmbill', 'dotpe', 'posist', 'ristro365', 'other'], default: 'native', index: true },
      importId: { type: Schema.Types.ObjectId, ref: 'ConnectImport', index: true },
      importedAt: { type: Date },
    },
  },
  { timestamps: true }
);

CustomerSchema.index({ restaurantId: 1, phone: 1 }, { unique: true });

CustomerSchema.pre('save', function (next) {
  if (this.isModified('phone')) {
    this.phone = normalizePhone(this.phone);
  }
  next();
});

export function normalizePhoneForLookup(phone) {
  return normalizePhone(phone);
}

export default mongoose.model('Customer', CustomerSchema);
