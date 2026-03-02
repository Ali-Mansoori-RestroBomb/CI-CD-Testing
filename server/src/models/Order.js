import mongoose from 'mongoose';

const { Schema } = mongoose;

const OrderItemSchema = new Schema({
  menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
  name: { type: String },
  price: { type: Number },
  quantity: { type: Number, required: true },
  instructions: { type: String },
  variantKey: { type: String },
  variantLabel: { type: String },
});

const OrderSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    orderNumber: { type: String },
    orderType: { type: String, enum: ['dine_in', 'delivery'], required: true },
    tableId: { type: Schema.Types.ObjectId, ref: 'Table' },
    tableNumber: { type: Number },
    sessionId: { type: Schema.Types.ObjectId, ref: 'TableSession' },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    customerName: { type: String },
    customerPhone: { type: String },
    delivery: {
      address: { type: String },
      landmark: { type: String },
      phone: { type: String },
      riderId: { type: Schema.Types.ObjectId, ref: 'Rider' },
      riderName: { type: String },
    },
    items: [OrderItemSchema],
    subtotal: { type: Number },
    deliveryCharge: { type: Number, default: 0 },
    total: { type: Number },
    status: {
      type: String,
      enum: [
        'pending_approval',
        'rejected',
        'payment_pending',
        'received',
        'preparing',
        'ready',
        'served',
        'out_for_delivery',
        'delivered',
        'cancelled',
      ],
      default: 'received',
    },
    tableType: { type: String, enum: ['dine_in', 'room'], default: 'dine_in' },
    captainNote: { type: String },
    captainActedBy: { type: Schema.Types.ObjectId, ref: 'Staff' },
    captainActedAt: { type: Date },
    payment: {
      method: {
        type: String,
        enum: ['cash', 'razorpay', 'cashfree', 'phonepe', 'paytm', 'manual'],
        default: 'cash',
      },
      status: {
        type: String,
        enum: ['pending', 'created', 'paid', 'failed', 'refunded'],
        default: 'pending',
      },
      gatewayOrderId: { type: String },
      gatewayPaymentId: { type: String },
      gatewaySignature: { type: String },
      amount: { type: Number },
      currency: { type: String, default: 'INR' },
      paidAt: { type: Date },
      failedAt: { type: Date },
      failureReason: { type: String },
      attempts: { type: Number, default: 0 },
    },
    estimatedTime: { type: Number },
    preparingAt: { type: Date },
    readyAt: { type: Date },
    moodSelected: { type: String },
    appliedOffer: {
      offerId: { type: Schema.Types.ObjectId, ref: 'Offer' },
      code: { type: String },
      label: { type: String },
      discountAmount: { type: Number, default: 0 },
    },
    isReviewed: { type: Boolean, default: false },
    reviewPromptSentAt: { type: Date },
    printedAt: { type: Date },
  },
  { timestamps: true }
);

OrderSchema.pre('save', async function (next) {
  if (this.isNew && !this.orderNumber) {
    const count = await mongoose.model('Order').countDocuments({
      restaurantId: this.restaurantId,
    });
    this.orderNumber = `ORD-${String(count + 1).padStart(4, '0')}`;
  }
  next();
});

OrderSchema.index({ restaurantId: 1, orderNumber: 1 }, { unique: true });
OrderSchema.index({ restaurantId: 1, status: 1 });
OrderSchema.index({ restaurantId: 1, status: 1, tableType: 1 });
OrderSchema.index({ sessionId: 1 });
OrderSchema.index({ customerId: 1 });
OrderSchema.index({ 'payment.gatewayOrderId': 1 }, { sparse: true });

export default mongoose.model('Order', OrderSchema);
