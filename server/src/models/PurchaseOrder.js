import mongoose from 'mongoose';

const { Schema } = mongoose;

const POItemSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    ingredientName: { type: String },
    orderedQty: { type: Number, required: true },
    receivedQty: { type: Number, default: 0 },
    unitCost: { type: Number, default: 0 },
  },
  { _id: false }
);

const PurchaseOrderSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier' },
    poNumber: { type: String },
    status: {
      type: String,
      enum: ['draft', 'sent', 'partial', 'received', 'cancelled'],
      default: 'draft',
    },
    items: { type: [POItemSchema], default: [] },
    totalAmount: { type: Number, default: 0 },
    sentAt: { type: Date },
    expectedDeliveryAt: { type: Date },
    receivedAt: { type: Date },
    paymentStatus: { type: String, enum: ['unpaid', 'paid'], default: 'unpaid' },
    paidExpenseId: { type: Schema.Types.ObjectId, ref: 'Expense', default: null },
    notes: { type: String },
  },
  { timestamps: true }
);

PurchaseOrderSchema.index({ restaurantId: 1, createdAt: -1 });

PurchaseOrderSchema.pre('save', async function (next) {
  if (!this.poNumber) {
    const count = await mongoose.model('PurchaseOrder').countDocuments({ restaurantId: this.restaurantId });
    this.poNumber = `PO-${String(count + 1).padStart(4, '0')}`;
  }
  next();
});

export default mongoose.model('PurchaseOrder', PurchaseOrderSchema);
