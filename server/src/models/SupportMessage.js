import mongoose from 'mongoose';

const { Schema } = mongoose;

// One row per chat message (2026-10-02 support chat). Replaces the embedded
// SupportTicket.messages[] so a live chat is one small insert, the pool query
// never drags threads along, and "load older" is an index range.
const SupportMessageSchema = new Schema(
  {
    ticketId: { type: Schema.Types.ObjectId, ref: 'SupportTicket', required: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    sender: { type: String, enum: ['owner', 'admin', 'system'], required: true },
    senderId: { type: String, default: null },
    senderName: { type: String },
    body: { type: String, maxlength: 2000, required: true },
    attachments: {
      type: [{ _id: false, url: { type: String, required: true }, kind: { type: String, enum: ['image'], default: 'image' } }],
      validate: [(a) => a.length <= 3, 'At most 3 attachments'],
      default: [],
    },
    clientMsgId: { type: String },
    // 'admin' = context note auto-attached to a new chat (route, app version,
    // browser). Never returned to or emitted at the restaurant.
    visibility: { type: String, enum: ['all', 'admin'], default: 'all' },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

SupportMessageSchema.index({ ticketId: 1, createdAt: 1 });
SupportMessageSchema.index(
  { ticketId: 1, clientMsgId: 1 },
  { unique: true, partialFilterExpression: { clientMsgId: { $type: 'string' } } }
);

export default mongoose.model('SupportMessage', SupportMessageSchema);
