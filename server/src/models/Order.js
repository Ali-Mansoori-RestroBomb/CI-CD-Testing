import mongoose from 'mongoose';

const { Schema } = mongoose;

const OrderItemSchema = new Schema({
  menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
  name: { type: String },
  price: { type: Number },
  quantity: { type: Number, required: true },
  instructions: { type: String },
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
    estimatedTime: { type: Number },
    preparingAt: { type: Date },
    readyAt: { type: Date },
    moodSelected: { type: String },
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
OrderSchema.index({ sessionId: 1 });
OrderSchema.index({ customerId: 1 });

export default mongoose.model('Order', OrderSchema);
