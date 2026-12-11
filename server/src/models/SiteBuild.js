import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One rebuild of the marketing site. Publishing enqueues one of these; the
 * site-build-runner drains the queue.
 *
 * This is deliberately NOT the Alert model: Alert requires a restaurantId and
 * its type enum covers restaurant health only. A site build belongs to no
 * restaurant.
 */
const SiteBuildSchema = new Schema(
  {
    status: {
      type: String,
      enum: ['pending', 'running', 'succeeded', 'failed'],
      default: 'pending',
      index: true,
    },
    /**
     * 'live' publishes to `current`; 'preview' to the preview site (see
     * services/siteBuildTarget.js) and never touches `current`. Documents
     * written before previews existed have no kind and are live — every
     * query in siteBuild.service.js reads a missing kind that way.
     */
    kind: { type: String, enum: ['live', 'preview'], default: 'live' },
    /** The page whose submit queued this preview. Informational: a preview
     *  build renders every draft on the site, not only this page's. */
    pageId: { type: Schema.Types.ObjectId, ref: 'SitePage', default: null },
    triggeredBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    reason: { type: String, default: '' },
    runnerId: { type: String, default: '' },
    /**
     * Process-group id of this build's spawned child, recorded right after a
     * successful spawn (the runner spawns detached, so the child's pid IS the
     * pgid). Lets a freshly-started runner find and kill a build's orphaned
     * process group if the previous runner died mid-build — see
     * `reclaimOrphanedBuilds` in siteBuild.service.js.
     */
    pgid: { type: Number, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    /** Tail of the build output, truncated. */
    log: { type: String, default: '' },
    /** Release directory this build swapped `current` to, on success. */
    releasePath: { type: String, default: '' },
  },
  { timestamps: true }
);

SiteBuildSchema.index({ createdAt: -1 });
SiteBuildSchema.index({ status: 1, kind: 1, createdAt: 1 });

export default mongoose.model('SiteBuild', SiteBuildSchema);
