import mongoose from 'mongoose';

const { Schema } = mongoose;

/** One row per reminder actually sent. The unique index is the de-dup: the
 *  reminder cron inserts first and sends only if the insert won. Rows expire
 *  after 7 days. */
const OpsReminderLogSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    /** Identifies the task instance being reminded about. */
    itemRef: { type: String, required: true },
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    kind: { type: String, enum: ['due_soon', 'overdue'], required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

OpsReminderLogSchema.index({ itemRef: 1, staffId: 1, kind: 1 }, { unique: true });
OpsReminderLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

export default mongoose.model('OpsReminderLog', OpsReminderLogSchema);
