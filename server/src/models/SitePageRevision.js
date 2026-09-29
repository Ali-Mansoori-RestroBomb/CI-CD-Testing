import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Append-only history of a SitePage. One row per draft save, apply and
 * restore. Restore writes an old snapshot forward; rows are never edited.
 */
const SitePageRevisionSchema = new Schema(
  {
    pageId: { type: Schema.Types.ObjectId, ref: 'SitePage', required: true, index: true },
    /** { seo, content, schemaVersion } as it stood after the change. */
    snapshot: { type: Schema.Types.Mixed, required: true },
    kind: { type: String, enum: ['save', 'apply', 'restore'], required: true },
    editedBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    note: { type: String, default: '' },
  },
  { timestamps: true }
);

SitePageRevisionSchema.index({ pageId: 1, createdAt: -1 });

export default mongoose.model('SitePageRevision', SitePageRevisionSchema);
