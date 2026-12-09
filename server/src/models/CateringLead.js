import mongoose from 'mongoose';

const { Schema } = mongoose;

/** Bulk-order / party / office-lunch enquiry from the public menu page. */
const CateringLeadSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    name: { type: String, default: '' },
    phone: { type: String, required: true },
    people: { type: Number },
    eventDate: { type: Date },
    note: { type: String, default: '', maxlength: 500 },
    status: { type: String, enum: ['new', 'contacted'], default: 'new' },
  },
  { timestamps: true }
);

CateringLeadSchema.index({ restaurantId: 1, createdAt: -1 });

export default mongoose.models.CateringLead || mongoose.model('CateringLead', CateringLeadSchema);
