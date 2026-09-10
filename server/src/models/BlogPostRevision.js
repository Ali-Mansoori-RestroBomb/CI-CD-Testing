import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Append-only history. A restore writes an old snapshot FORWARD as a new
 * revision; nothing here is ever mutated or deleted.
 */
const BlogPostRevisionSchema = new Schema(
  {
    postId: { type: Schema.Types.ObjectId, ref: 'BlogPost', required: true, index: true },
    /** Full field set of the post as of this save. */
    snapshot: { type: Schema.Types.Mixed, required: true },
    editedBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    /** True when the body in this snapshot came from the AI drafting action. */
    aiGenerated: { type: Boolean, default: false },
    note: { type: String, default: '' },
  },
  { timestamps: true }
);

BlogPostRevisionSchema.index({ postId: 1, createdAt: -1 });

export default mongoose.model('BlogPostRevision', BlogPostRevisionSchema);
