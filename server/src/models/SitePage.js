import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One editable page of the marketing site: its SEO and (from Plan 2) its
 * content. `live` is what the next site build renders; `draft` is pending
 * work. Every write goes through sitePage.service.js — never update this
 * model anywhere else.
 *
 * `live.seo`, `live.content` and `draft` are Mixed: their shape is owned by
 * server/src/cms/pure/ (seoRules.js now, page schemas in Plan 2), not by
 * Mongoose.
 */
const SitePageSchema = new Schema(
  {
    route: { type: String, required: true, unique: true },
    label: { type: String, default: '' },
    group: { type: String, default: '' },
    schemaKey: { type: String, default: '' },
    /** Position in SITE_ROUTES, for listing. */
    order: { type: Number, default: 0 },
    live: {
      seo: { type: Schema.Types.Mixed, default: null },
      content: { type: Schema.Types.Mixed, default: null },
      schemaVersion: { type: Number, default: 0 },
    },
    draft: { type: Schema.Types.Mixed, default: null },
    draftStatus: { type: String, enum: ['none', 'draft', 'in_review'], default: 'none' },
    /** Bumped on every draft change; the optimistic-concurrency token. */
    draftRevision: { type: Number, default: 0 },
    /** The code defaults, copied in by website/scripts/seed-site-pages.mjs.
     *  Informational only: the editor shows them as placeholders. */
    seoDefaults: { type: Schema.Types.Mixed, default: null },
    lastAppliedAt: { type: Date, default: null },
    lastAppliedBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    lastBuiltAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.model('SitePage', SitePageSchema);
