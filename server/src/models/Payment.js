import mongoose from 'mongoose';

const { Schema } = mongoose;

const PaymentSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  amount: { type: Number, required: true },
  method: {
    type: String,
    enum: ['bank_transfer', 'upi', 'cash', 'cheque', 'other'],
    required: true,
  },
  reference: { type: String },
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },
  receivedDate: { type: Date, required: true },
  notes: { type: String },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
  recordedByName: { type: String, required: true },
  invoiceNumber: { type: String },
  invoiceUrl: { type: String },
  createdAt: { type: Date, default: Date.now },
});

PaymentSchema.index({ restaurantId: 1, periodStart: 1 });

export default mongoose.model('Payment', PaymentSchema);
