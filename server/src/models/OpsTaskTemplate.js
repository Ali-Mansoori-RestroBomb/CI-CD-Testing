import mongoose from 'mongoose';
import { RECURRENCE_KINDS } from '../services/opsRecurrence.service.js';
import { OPS_PROOFS, AssigneeSchema } from './OpsProcess.js';

const { Schema } = mongoose;

/**
 * A recurring standard: "deep clean the fryer every Sunday, photo, and I want
 * to see it."
 *
 * This is a DEFINITION, never a job. `opsTask.service.js` materialises one
 * real `OpsTask` per due date from it, and that instance carries the full
 * lifecycle — assigned, notified, submitted with proof, reviewed, flagged.
 * There is no second, lesser kind of recurring work.
 *
 * The split is the same one `OpsProcess -> OpsRun` already uses, and it is
 * what keeps every read of `OpsTask` "real work" with no filtering: a report
 * cannot count a definition as an outstanding job, and a staff screen cannot
 * show someone a template as if it were today's job.
 */
const RecurrenceSchema = new Schema({
  kind: { type: String, enum: RECURRENCE_KINDS, required: true },
  daysOfWeek: { type: [Number], default: undefined },
  daysOfMonth: { type: [Number], default: undefined },
  everyNDays: { type: Number, default: undefined },
  startDate: { type: String, default: undefined },
}, { _id: false });

const OpsTaskTemplateSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  title: { type: String, required: true, trim: true },
  details: { type: String, default: '', trim: true },
  assignee: { type: AssigneeSchema, default: () => ({ kind: 'role' }) },
  proof: { type: String, enum: OPS_PROOFS, default: 'none' },
  recurrence: { type: RecurrenceSchema, required: true },

  /** "HH:mm" in the OUTLET's local time, not UTC. Advisory in stage 1 —
   *  stage 2's on-time comparison is what reads it, where the outlet's
   *  timezone is in hand and the comparison is the point. */
  dueTime: { type: String, default: '' },

  isActive: { type: Boolean, default: true },

  /** A chain-set standard. `groupId` is set only when source === 'chain'.
   *  The template still lives in the OUTLET — deleting the group leaves it. */
  source: { type: String, enum: ['outlet', 'chain'], default: 'outlet' },
  groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', default: null },

  createdBy: {
    kind: { type: String, enum: ['staff', 'group'], default: 'staff' },
    userId: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, default: '' },
  },
}, { timestamps: true });

export default mongoose.models.OpsTaskTemplate || mongoose.model('OpsTaskTemplate', OpsTaskTemplateSchema);
