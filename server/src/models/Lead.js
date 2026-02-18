import mongoose from 'mongoose';

const { Schema } = mongoose;

const LeadSchema = new Schema(
  {
    name: { type: String },
    restaurantName: { type: String },
    city: { type: String },
    phone: { type: String },
    email: { type: String },
    tableCount: { type: Number },
    status: { type: String, default: 'new' },
    notes: { type: String },
    source: { type: String },
  },
  { timestamps: true }
);

LeadSchema.index({ status: 1 });
LeadSchema.index({ createdAt: -1 });

export default mongoose.model('Lead', LeadSchema);
