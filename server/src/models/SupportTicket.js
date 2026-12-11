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

export const ACTIVE_STATUSES = ['open', 'claimed'];

const ClaimEventSchema = new Schema(
  {
    adminId: { type: Schema.Types.ObjectId, ref: 'Admin' },
    adminName: String,
    action: { type: String, enum: ['claim', 'release', 'reassign', 'reopen', 'auto_release'] },
    by: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const SupportTicketSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    channel: { type: String, enum: ['chat', 'form'], default: 'chat' },
    raisedBy: { type: String, required: true },
    raisedByName: { type: String },
    raisedByRole: { type: String, enum: ['owner', 'manager'] },
    category: {
      type: String,
      enum: ['billing', 'technical', 'feature_request', 'plan_change', 'bug_report', 'other', 'uncategorised'],
      default: 'uncategorised',
    },
    subject: { type: String, required: true, maxlength: 150 },
    description: { type: String, maxlength: 2000 },
    screenshots: [{ type: String }],
    priority: { type: String, enum: ['normal', 'urgent'], default: 'normal' },
    // Only supportChat.service.js writes status — it keeps `active` in step.
    status: { type: String, enum: ['open', 'claimed', 'resolved', 'closed'], default: 'open' },
    active: { type: Boolean, default: true },
    claimedBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    claimedByName: { type: String },
    claimedByRole: { type: String, enum: ['root', 'support', 'sales'] },
    claimedAt: { type: Date },
    claimHistory: [ClaimEventSchema],
    // Mirrors claimedBy so the complaints+tickets support queue's assignedTo filter keeps working.
    assignedTo: { type: Schema.Types.ObjectId, ref: 'Admin' },
    assignedToName: { type: String },
    lastMessageAt: { type: Date },
    lastMessageFrom: { type: String, enum: ['owner', 'admin', 'system'] },
    lastMessagePreview: { type: String, maxlength: 120 },
    messageCount: { type: Number, default: 0 },
    ownerUnread: { type: Number, default: 0 },
    adminUnread: { type: Number, default: 0 },
    staleAlertedAt: { type: Date },
    /** @deprecated read-only; migrated to SupportMessage by migrate-support-messages.js. Remove next release. */
    messages: [MessageSchema],
    internalNotes: [InternalNoteSchema],
    firstResponseAt: { type: Date },
    resolvedAt: { type: Date },
    closedAt: { type: Date },
    satisfaction: {
      rating: { type: Number, min: 1, max: 5 },
      comment: { type: String, maxlength: 500 },
    },
  },
  { timestamps: true }
);

SupportTicketSchema.index({ restaurantId: 1, status: 1 });
SupportTicketSchema.index({ assignedTo: 1, status: 1 });
SupportTicketSchema.index({ status: 1, createdAt: 1 });
SupportTicketSchema.index({ claimedBy: 1, status: 1, lastMessageAt: -1 });
SupportTicketSchema.index(
  { restaurantId: 1 },
  { unique: true, name: 'one_active_chat_per_restaurant', partialFilterExpression: { channel: 'chat', active: true } }
);

export default mongoose.model('SupportTicket', SupportTicketSchema);
