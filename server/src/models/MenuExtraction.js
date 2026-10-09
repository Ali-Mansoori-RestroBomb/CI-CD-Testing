import mongoose from 'mongoose';

const { Schema } = mongoose;

/** One uploaded file of a photo → menu extraction job (spec #56 §7.1). */
const ExtractionFileSchema = new Schema({
  name: String,
  mime: String,
  size: Number,
  sha256: String,
  storageKey: { type: String, default: null },
  url: { type: String, default: null },
  status: { type: String, enum: ['queued', 'extracting', 'done', 'failed'], default: 'queued' },
  error: { type: String, default: null },
  issues: { type: [String], default: undefined },
  result: { type: Schema.Types.Mixed, default: null },
  usage: { type: Schema.Types.Mixed, default: null },
  attempts: { type: Number, default: 0 },
  queuedAt: Date,
  startedAt: Date,
  finishedAt: Date,
}, { _id: false });

const MenuExtractionSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  status: {
    type: String,
    enum: ['extracting', 'review', 'committing', 'committed', 'undoing', 'undone'],
    default: 'extracting',
    index: true,
  },
  files: { type: [ExtractionFileSchema], default: [] },
  draft: {
    rows: { type: [Schema.Types.Mixed], default: undefined },
    fileIndexes: { type: [Number], default: undefined },
    savedAt: Date,
  },
  commit: {
    connectImportId: { type: Schema.Types.ObjectId, ref: 'ConnectImport' },
    created: Number,
    updated: Number,
    skipped: Number,
    committedAt: Date,
    committedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    updatedSnapshots: { type: [Schema.Types.Mixed], default: undefined },
  },
  totals: {
    costUsd: { type: Number, default: 0 },
    tokensIn: { type: Number, default: 0 },
    tokensOut: { type: Number, default: 0 },
  },
  filesPurgedAt: Date,
}, { timestamps: true });

MenuExtractionSchema.index({ restaurantId: 1, createdAt: -1 });

export default mongoose.model('MenuExtraction', MenuExtractionSchema);
