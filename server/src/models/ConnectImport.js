import mongoose from 'mongoose';

const ConnectImportSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  posSource: String,
  detectorVersion: String,
  uploadedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  uploadedAt: { type: Date, default: Date.now },
  files: [{
    name: String,
    size: Number,
    sha256: String,
    entityType: { type: String, enum: ['orders', 'menu', 'customers', 'inventory'] },
    localPath: { type: String },
    mime: { type: String },
  }],
  mapping: mongoose.Schema.Types.Mixed,
  status: {
    type: String,
    enum: ['uploading', 'parsing', 'mapping', 'ingesting', 'aggregating', 'completed', 'completed_partial', 'failed', 'cancelled'],
    default: 'uploading',
    index: true,
  },
  counts: {
    ordersIngested: { type: Number, default: 0 },
    orderLinesIngested: { type: Number, default: 0 },
    menuItemsIngested: { type: Number, default: 0 },
    customersIngested: { type: Number, default: 0 },
    inventoryMovementsIngested: { type: Number, default: 0 },
    rowsSkipped: { type: Number, default: 0 },
    rowsFailed: { type: Number, default: 0 },
  },
  errors: [{ row: Number, file: String, reason: String }],
  cancelRequested: { type: Boolean, default: false },
  completedAt: Date,
  /** Persisted preview payload for manual-mapping imports so a reconnecting client can GET it. */
  preview: mongoose.Schema.Types.Mixed,
}, {
  timestamps: true,
  // `errors` shadows a Mongoose document property name. It works for how this
  // model is used (the import job's per-row failures, read as plain data), and
  // renaming it would need a data migration — so silence the boot warning.
  suppressReservedKeysWarning: true,
});

ConnectImportSchema.index({ restaurantId: 1, uploadedAt: -1 });

export default mongoose.model('ConnectImport', ConnectImportSchema);
