import mongoose from 'mongoose';
import { OPS_PROOFS, AUTO_SOURCES } from './OpsProcess.js';

const { Schema } = mongoose;

const EntrySchema = new Schema({
  taskId: { type: Schema.Types.ObjectId, required: true },

  // SNAPSHOTTED at materialisation. Without this, renaming or deleting a task
  // silently rewrites what last month's records say happened — an operations
  // log that changes retroactively is worse than none, because it is trusted.
  label: { type: String, required: true },

  /**
   * Both SNAPSHOTTED. `category` is the key so the client can group; the
   * LABEL is copied because renaming or deleting a category must not rewrite
   * what last month's records say happened — same rule as `label` above.
   *
   * NOT `required` (review round 2, Critical 1), on purpose, unlike `label`:
   * `tickEntry` loads a run via `findOne` (no validation) and later calls
   * `run.save()`, which validates the WHOLE document — every entry, not
   * just the one being touched. A run that predates this feature (raw
   * pre-migration data, or one materialised in the window between this code
   * deploying and migrate-ops-categories.js actually running) has neither
   * field on some entries; making them required would 500 every tick on
   * such a run, not just reads of the missing data. `migrate-ops-
   * categories.js` backfills both once it runs.
   */
  category: { type: String },
  categoryLabel: { type: String },
  assignee: { type: Object, default: undefined },
  proof: { type: String, enum: OPS_PROOFS, default: 'none' },

  status: { type: String, enum: ['pending', 'done'], default: 'pending' },
  doneBy: { type: Schema.Types.ObjectId, default: null },
  doneByName: { type: String, default: '' },
  doneAt: { type: Date, default: null },
  note: { type: String, default: '' },
  photoUrl: { type: String, default: '' },
  /**
   * Every proof photo, in the order they were taken (9T-24). `photoUrl` above
   * is kept as the FIRST of these, so anything that only knows the old single
   * field (older clients, raw DB reads) still sees a photo. Readers go through
   * `entryPhotos()` in opsRun.controller.js, which falls back to `photoUrl`
   * for a run ticked before this field existed. `default: undefined` so
   * existing runs are not rewritten with an empty array on their next save.
   */
  photoUrls: { type: [String], default: undefined },

  /** True when a system signal marked it, so the UI can say the system did it
   *  rather than a person. */
  auto: { type: Boolean, default: false },

  /**
   * Also SNAPSHOTTED (task-7 review, Important 2), same reasoning as label/
   * category/proof above — but this one exists for a PENDING entry, not a done
   * one. `auto` only ever turns true once `opsAutoSatisfy.service.js` has
   * actually fired, so a task that is fed by a signal but hasn't happened yet
   * arrives at the client as indistinguishable from an ordinary hand-tickable
   * task ({ status: 'pending', auto: false } either way). `getToday`'s
   * consumer needs to know a task IS system-fed before that first firing, to
   * withhold the tick button — `tickEntry` already refuses it
   * (`task.autoSource`, looked up from `OpsProcess.tasks`), so a button that
   * appears anyway is a real 400, not a hypothetical one.
   */
  autoSource: { type: String, enum: AUTO_SOURCES, default: undefined },
}, { _id: false });

const OpsRunSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  processId: { type: Schema.Types.ObjectId, ref: 'OpsProcess', required: true },

  /** Business date in IST, 'YYYY-MM-DD', matching the rest of the product. */
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  entries: { type: [EntrySchema], default: [] },
}, { timestamps: true });

// The lazy-materialisation key. A page-open and an auto-event can both be the
// first touch of a day; the unique index is what keeps that race to one run.
OpsRunSchema.index({ restaurantId: 1, processId: 1, date: 1 }, { unique: true });

export default mongoose.model('OpsRun', OpsRunSchema);
