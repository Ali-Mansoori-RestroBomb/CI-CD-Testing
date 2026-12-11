import mongoose from 'mongoose';
import { OPS_PROOFS, AssigneeSchema } from './OpsProcess.js';

const { Schema } = mongoose;

/**
 * The four states a job can be in.
 *
 * `submitted` IS the done state — the decision taken was "flag only what is
 * wrong", so a COO who never opens the list has not thereby left twelve
 * outlets in limbo. `accepted` is an explicit thumbs-up, available and never
 * required. `flagged` is a TRANSITION back to actionable, not a terminal
 * state.
 *
 * Deliberately NOT 'done': that is the checklist's word, and using it here
 * would make a run entry and a task look interchangeable when their
 * lifecycles are not.
 */
export const TASK_STATUSES = ['open', 'submitted', 'accepted', 'flagged'];

/** The per-task timeline's vocabulary. */
export const TASK_ACTIONS = [
  'created', 'assigned', 'reassigned', 'submitted', 'flagged', 'accepted', 'reopened',
];

const ActorSchema = new Schema({
  // 'system' is the actor for a materialised recurring instance, so its
  // history opens with "created by the schedule" rather than an empty list
  // or a misleading person.
  kind: { type: String, enum: ['staff', 'group', 'system'], required: true },
  userId: { type: Schema.Types.ObjectId, default: null },
  name: { type: String, default: '' },
}, { _id: false });

/**
 * Append-only. Written INSIDE the same update as the state change, never as a
 * follow-up write — a history that can be one step behind the status is worse
 * than none, because it is the thing being trusted in a dispute.
 *
 * An array on the doc rather than a collection: it is read only with its task,
 * it is bounded (a task with forty events is already pathological), and it
 * must be written atomically with the status.
 */
const HistorySchema = new Schema({
  at: { type: Date, default: Date.now },
  actor: { type: ActorSchema, required: true },
  action: { type: String, enum: TASK_ACTIONS, required: true },
  detail: { type: String, default: '' },
}, { _id: false });

const PersonSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, default: null },
  // SNAPSHOTTED. A staff member who leaves must not erase who did the work.
  name: { type: String, default: '' },
}, { _id: false });

const OpsTaskSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },

  /** null for a one-off. Set to the template that materialised this instance. */
  templateId: { type: Schema.Types.ObjectId, ref: 'OpsTaskTemplate', default: null },

  // All four SNAPSHOTTED from the template at materialisation. Editing the
  // template must not rewrite what last month says happened — the same rule
  // OpsRun entries follow for label and category.
  title: { type: String, required: true, trim: true },
  details: { type: String, default: '', trim: true },
  assignee: { type: AssigneeSchema, default: () => ({ kind: 'role' }) },
  proof: { type: String, enum: OPS_PROOFS, default: 'none' },

  /**
   * "YYYY-MM-DD" in the outlet's local time. Same string form as OpsRun.date.
   *
   * Deliberately NOT a UTC Date: a single instant would need the outlet's
   * timezone at every write, and getting that wrong shifts a task onto the
   * wrong day for the shop that owns it. `dueTime` ("HH:mm", local) rides
   * alongside; stage 2 compares submittedAt against both, where the timezone
   * is in hand and the comparison is the point.
   */
  dueYmd: { type: String, required: true },
  dueTime: { type: String, default: '' },

  status: { type: String, enum: TASK_STATUSES, default: 'open', index: true },

  createdBy: {
    kind: { type: String, enum: ['staff', 'group', 'system'], default: 'staff' },
    userId: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, default: '' },
  },

  submittedBy: { type: PersonSchema, default: () => ({}) },
  submittedAt: { type: Date, default: null },
  note: { type: String, default: '' },
  photoUrls: { type: [String], default: [] },

  reviewedBy: { type: PersonSchema, default: () => ({}) },
  reviewedAt: { type: Date, default: null },
  flagReason: { type: String, default: '' },

  history: { type: [HistorySchema], default: [] },

  source: { type: String, enum: ['outlet', 'chain'], default: 'outlet' },
  groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', default: null },
}, { timestamps: true });

/** The staff screen's query: my outlet, this day, ordered. */
OpsTaskSchema.index({ restaurantId: 1, dueYmd: 1, status: 1 });

/**
 * ONE instance per template per due day — this is what makes materialisation
 * race-safe. The screen-open path and the reminder path both upsert; without
 * this index a race produces two copies of Sunday's fryer clean.
 *
 * Partial on `templateId: { $type: 'objectId' }` so one-off tasks (templateId
 * null) are excluded — otherwise two one-offs due the same day would collide.
 * Same trick Notification's dedupe index already uses, and for the same
 * reason: partialFilterExpression has no $ne.
 */
OpsTaskSchema.index(
  { templateId: 1, dueYmd: 1 },
  { unique: true, partialFilterExpression: { templateId: { $type: 'objectId' } } },
);

export default mongoose.models.OpsTask || mongoose.model('OpsTask', OpsTaskSchema);
