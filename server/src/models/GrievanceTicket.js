import mongoose from 'mongoose';

const GrievanceTicketSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  openedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  openedAt: { type: Date, default: Date.now },
  subject: { type: String, required: true },
  body: { type: String, required: true },
  status: { type: String, enum: ['open', 'acknowledged', 'resolved'], default: 'open', index: true },
  ackBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ackAt: Date,
  resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  resolvedAt: Date,
  resolutionNote: String,
  dpdpClassification: { type: String, enum: ['access', 'correction', 'erasure', 'consent_withdrawal', 'general'], required: true },
}, { timestamps: true });

GrievanceTicketSchema.index({ restaurantId: 1, status: 1, openedAt: -1 });

export default mongoose.model('GrievanceTicket', GrievanceTicketSchema);
