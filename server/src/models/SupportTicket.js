import mongoose from 'mongoose';

const { Schema } = mongoose;

const MessageSchema = new Schema(
  {
    sender: { type: String, enum: ['owner', 'admin'], required: true },
    senderName: { type: String },
    body: { type: String, maxlength: 2000, required: true },
    attachments: [{ type: String }],
    timestamp: { type: Date, default: Date.now },
  },
  { _id: true }
);

const InternalNoteSchema = new Schema(
  {
    body: { type: String, required: true },
    addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    addedByName: { type: String },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: true }
);

const SupportTicketSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    raisedBy: { type: String, required: true },
    raisedByName: { type: String },
    category: {
      type: String,
      enum: ['billing', 'technical', 'feature_request', 'plan_change', 'bug_report', 'other'],
      required: true,
    },
    subject: { type: String, required: true, maxlength: 150 },
    description: { type: String, required: true, maxlength: 2000 },
    screenshots: [{ type: String }],
    priority: {
      type: String,
      enum: ['normal', 'urgent'],
      default: 'normal',
    },
    status: {
      type: String,
      enum: ['open', 'in_progress', 'awaiting_reply', 'resolved', 'closed'],
      default: 'open',
    },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'Admin' },
    assignedToName: { type: String },
    messages: [MessageSchema],
    internalNotes: [InternalNoteSchema],
    firstResponseAt: { type: Date },
    resolvedAt: { type: Date },
    satisfaction: {
      rating: { type: Number, min: 1, max: 5 },
      comment: { type: String, maxlength: 500 },
    },
  },
  { timestamps: true }
);

SupportTicketSchema.index({ restaurantId: 1, status: 1 });
SupportTicketSchema.index({ assignedTo: 1, status: 1 });

export default mongoose.model('SupportTicket', SupportTicketSchema);
