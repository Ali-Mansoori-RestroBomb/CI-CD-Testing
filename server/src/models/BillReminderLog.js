import mongoose from 'mongoose';

const { Schema } = mongoose;

/** One row per bill reminder actually sent. The unique index is the de-dup: the
 *  reminder cron inserts first and sends only if the insert won. Rows expire
 *  after 60 days. */
const BillReminderLogSchema = new Schema(
  {
    occurrenceId: { type: Schema.Types.ObjectId, ref: 'BillOccurrence', required: true },
    recipientKey: { type: String, required: true },
    /** 'before_3d' | 'due_day' | 'overdue:<YYYY-MM-DD>' */
    slot: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

BillReminderLogSchema.index({ occurrenceId: 1, recipientKey: 1, slot: 1 }, { unique: true });
BillReminderLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 24 * 60 * 60 });

export default mongoose.model('BillReminderLog', BillReminderLogSchema);
