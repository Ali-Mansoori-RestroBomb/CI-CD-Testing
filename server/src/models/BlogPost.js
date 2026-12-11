import mongoose from 'mongoose';
import { BLOG_CATEGORIES } from '../services/blogPolicy.js';

const { Schema } = mongoose;

/**
 * One marketing blog post, current state only. History lives in
 * BlogPostRevision. Every write goes through blogPost.service.js.
 */
const BlogPostSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    metaTitle: { type: String, default: '' },
    metaDescription: { type: String, default: '' },
    /** MDX source. */
    body: { type: String, default: '' },
    category: { type: String, enum: BLOG_CATEGORIES, default: 'Operations' },
    /** Publication date shown on the post, YYYY-MM-DD. */
    date: { type: String, default: '' },
    /** Derived from body on every save — never typed. */
    readTime: { type: String, default: '1 min read' },
    keywords: { type: [String], default: [] },
    relatedSlugs: { type: [String], default: [] },
    heroImage: { type: String, default: '' },
    /** SEO overrides. Blank means "derive it": canonical = this post's own
     *  URL, social title/description = metaTitle/metaDescription, social image
     *  = the site default. Rules: server/src/cms/pure/seoRules.js. */
    canonical: { type: String, default: '' },
    ogTitle: { type: String, default: '' },
    ogDescription: { type: String, default: '' },
    ogImage: { type: String, default: '' },
    /** Robots noindex + dropped from the sitemap. Still listed on /blog. */
    noindex: { type: Boolean, default: false },
    authorId: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    status: {
      type: String,
      enum: ['draft', 'in_review', 'published'],
      default: 'draft',
      index: true,
    },
    /**
     * A held post can never publish, whoever clicks. This carries the rule
     * that used to be the MUST_STAY_DRAFT list in website/lib/blog.test.js.
     */
    policyHold: {
      held: { type: Boolean, default: false },
      reason: { type: String, default: '' },
    },
    /**
     * True from a "Draft with AI" save until the post next publishes. Its
     * facts and figures are unverified until an editor signs off, and the
     * editor doing that is usually in a different session from the writer
     * who clicked the button — so this lives on the post, not in the page.
     * Written only by blogPost.service.js; never caller-settable.
     */
    aiDrafted: { type: Boolean, default: false },
    publishedAt: { type: Date, default: null },
    lastBuiltAt: { type: Date, default: null },
  },
  { timestamps: true }
);

BlogPostSchema.index({ status: 1, date: -1 });

export default mongoose.model('BlogPost', BlogPostSchema);
