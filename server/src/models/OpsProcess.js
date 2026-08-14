import mongoose from 'mongoose';
import { RECURRENCE_KINDS } from '../services/opsRecurrence.service.js';
import { DEFAULT_CATEGORIES } from '../services/opsCategory.service.js';

const { Schema } = mongoose;

/** The five signals the system genuinely knows about. Deliberately excludes
 *  "social posted" and "inbox checked" — those are weak proxies, and a task
 *  that ticks itself wrongly is worse than one that never ticks. */
export const AUTO_SOURCES = [
  'stock_submitted', 'waste_logged', 'expense_recorded', 'day_closed', 'aggregator_live',
];

/** @deprecated Superseded by per-process categories. Retained only so
 *  migrate-ops-categories.js can recognise a pre-migration task. */
export const OPS_PHASES = ['opening', 'during', 'closing'];
export const OPS_PROOFS = ['none', 'note', 'photo'];

/** Same enum as Staff.role. Assignment rides on the existing people concept so
 *  HRMS extends it later instead of colliding with a second one. */
const STAFF_ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant', 'custom'];

const RecurrenceSchema = new Schema({
  kind: { type: String, enum: RECURRENCE_KINDS, required: true },
  daysOfWeek: { type: [Number], default: undefined },
  daysOfMonth: { type: [Number], default: undefined },
  everyNDays: { type: Number, default: undefined },
  startDate: { type: String, default: undefined },
}, { _id: false });

const AssigneeSchema = new Schema({
  kind: { type: String, enum: ['role', 'staff'], default: 'role' },
  role: { type: String, enum: STAFF_ROLES, default: undefined },
  staffId: { type: Schema.Types.ObjectId, ref: 'Staff', default: undefined },
}, { _id: false });

const CategorySchema = new Schema({
  key: { type: String, required: true, trim: true },
  label: { type: String, required: true, trim: true },
  order: { type: Number, default: 0 },
}, { _id: false });

const TaskSchema = new Schema({
  label: { type: String, required: true, trim: true },
  /** The `key` of a category on THIS process. Validated in
   *  opsProcess.controller.js — a task pointing at a category that does not
   *  exist would vanish from the staff screen. */
  category: { type: String, required: true, trim: true },
  order: { type: Number, default: 0 },
  assignee: { type: AssigneeSchema, default: () => ({ kind: 'role' }) },
  proof: { type: String, enum: OPS_PROOFS, default: 'none' },
  recurrence: { type: RecurrenceSchema, required: true },
  autoSource: { type: String, enum: AUTO_SOURCES, default: undefined },
});

const OpsProcessSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  name: { type: String, required: true, trim: true },
  categories: { type: [CategorySchema], default: () => DEFAULT_CATEGORIES.map((c) => ({ ...c })) },
  isActive: { type: Boolean, default: true },
  tasks: { type: [TaskSchema], default: [] },
}, { timestamps: true });

export default mongoose.model('OpsProcess', OpsProcessSchema);
