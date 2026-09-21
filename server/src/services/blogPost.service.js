/**
 * The single write path for BlogPost, in the spirit of stockMutator.service.js.
 *
 * Nothing else may change a post's fields or status. Everything here writes a
 * revision, and every move into `published` clears the policy validator first.
 */

import BlogPost from '../models/BlogPost.js';
import BlogPostRevision from '../models/BlogPostRevision.js';
import { validateForPublish } from './blogPolicy.js';
import { blogSlug, readTimeFor } from '../utils/blogFields.js';

/** Thrown when a publish is refused by editorial policy. Carries the details. */
export class PolicyError extends Error {
  constructor(violations) {
    super('Post does not meet publishing policy');
    this.name = 'PolicyError';
    this.violations = violations;
  }
}

/**
 * Tag a business error with the HTTP status it maps to, so callers (the
 * controller) can act on an explicit signal instead of guessing from message
 * text.
 */
function fail(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Legal moves. Anything not listed here is refused. */
const TRANSITIONS = {
  draft: ['in_review'],
  in_review: ['draft', 'published'],
  published: ['draft'],
};

/** Fields a caller is allowed to set. Everything else is derived or internal. */
const WRITABLE = [
  'slug', 'title', 'metaTitle', 'metaDescription', 'body',
  'category', 'date', 'keywords', 'relatedSlugs', 'heroImage',
  'canonical', 'ogTitle', 'ogDescription', 'ogImage', 'noindex',
];

export function canPublish(actor) {
  return actor?.role === 'root' || (actor?.permissions || []).includes('content_publish');
}

/**
 * A post that is already live only changes at an editor's say-so — they are
 * the approver, so they may still edit it. Anyone else (a writer holding only
 * `content`) is refused before either write path touches the document.
 */
function assertCanTouchLive(post, actor) {
  if (post.status === 'published' && !canPublish(actor)) {
    throw fail('Only an editor can change a live post', 403);
  }
}

export async function publishedSlugs() {
  const rows = await BlogPost.find({ status: 'published' }).select('slug').lean();
  return rows.map((r) => r.slug).sort();
}

/**
 * A live post's edit must still meet the same editorial policy a publish
 * transition would enforce. Round 1 made an editor's save/restore on a
 * `published` post ship immediately (it enqueues a build); without this, a
 * competitor name or repeated brand suffix could land straight on the site.
 * Worse than bad copy: Task 11's site build runs its own `assertPublishable`
 * over every published post and throws on exactly these violations, so that
 * build would fail and every later publish's build would fail with it, until
 * someone found and fixed this one post. Validates the post AFTER the edit
 * is applied in memory — that is what would actually ship — and never the
 * stored version. A draft/in_review post is not validated here; writers must
 * be able to save work in progress that doesn't meet policy yet.
 */
async function assertMeetsLivePolicy(post) {
  if (post.status !== 'published') return;
  const result = await validateForPublish(post.toObject(), { publishedSlugs: await publishedSlugs() });
  if (!result.ok) throw new PolicyError(result.violations);
}

/** Snapshot the post as it stands and append it to history. */
async function recordRevision(post, { actor, note = '', aiGenerated = false }) {
  await BlogPostRevision.create({
    postId: post._id,
    snapshot: post.toObject(),
    editedBy: actor?.id || null,
    aiGenerated,
    note,
  });
}

function applyWritable(post, data) {
  for (const field of WRITABLE) {
    if (data[field] !== undefined) post[field] = data[field];
  }
  post.readTime = readTimeFor(post.body);
}

export async function createPost({ data, actor }) {
  const slug = data.slug ? blogSlug(data.slug) : blogSlug(data.title);
  if (!slug) throw fail('A post needs a title that produces a usable slug', 400);
  if (await BlogPost.exists({ slug })) {
    throw fail(`The slug "${slug}" is already taken by another post`, 400);
  }

  const post = new BlogPost({ slug, status: 'draft', authorId: actor?.id || null });
  applyWritable(post, { ...data, slug });
  await post.save();
  await recordRevision(post, { actor, note: 'created' });
  return post;
}

export async function savePost({ postId, data, actor, note = '', aiGenerated = false }) {
  const post = await BlogPost.findById(postId);
  if (!post) throw fail('Post not found', 404);
  assertCanTouchLive(post, actor);

  // The slug only moves when it is asked to move by name. A title edit must
  // never quietly change a published URL.
  const next = { ...data };
  if (next.slug !== undefined) {
    const slug = blogSlug(next.slug);
    if (!slug) throw fail('That slug reduces to nothing usable', 400);
    // publishedAt is stamped on first publication and never cleared, so this
    // holds after an unpublish too: the old address was public, and nothing
    // redirects it. Until redirects exist, a published URL is permanent.
    if (slug !== post.slug && post.publishedAt) {
      throw fail(`This post has been published at /blog/${post.slug}, so its URL cannot change — links and search rankings point at it.`, 400);
    }
    if (slug !== post.slug && (await BlogPost.exists({ slug, _id: { $ne: post._id } }))) {
      throw fail(`The slug "${slug}" is already taken by another post`, 400);
    }
    next.slug = slug;
  }

  applyWritable(post, next);
  // Set here, cleared only by publishing (see `transition`). A human save
  // after an AI draft does not clear it: touching up prose is not the same
  // as checking every figure, and publishing is where that sign-off happens.
  if (aiGenerated) post.aiDrafted = true;
  await assertMeetsLivePolicy(post);
  await post.save();
  await recordRevision(post, { actor, note, aiGenerated });
  return post;
}

/**
 * Today in India, as YYYY-MM-DD — the format every stored post date uses
 * (`BlogPost.date`, the migrated posts, the site's date display). IST
 * because the blog's readers and editors are in India: a post published at
 * 01:00 IST should not carry yesterday's UTC date.
 */
function publishDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

export async function transition({ postId, to, actor }) {
  const post = await BlogPost.findById(postId);
  if (!post) throw fail('Post not found', 404);

  const legal = TRANSITIONS[post.status] || [];
  if (!legal.includes(to)) {
    throw fail(`"${post.status}" → "${to}" is not a legal transition`, 400);
  }

  // Leaving or entering published is an editor's call. Submitting is not.
  if ((to === 'published' || post.status === 'published') && !canPublish(actor)) {
    throw fail('You do not have permission to publish or unpublish posts', 403);
  }

  if (to === 'published') {
    // A post born in the CMS has no date until someone picks one. The date
    // shown on a post is its publication date, so a blank one is filled in
    // here — at the moment it becomes true — rather than at creation, which
    // could be weeks earlier. A date an editor chose is left alone. Filled
    // before validating so `date` is never the reason a publish fails; a
    // refused publish throws before save, so nothing persists.
    if (!String(post.date ?? '').trim()) post.date = publishDay();
    const result = await validateForPublish(post.toObject(), { publishedSlugs: await publishedSlugs() });
    if (!result.ok) throw new PolicyError(result.violations);
    if (!post.publishedAt) post.publishedAt = new Date();
    // Publishing is the editor's sign-off on an AI draft's facts.
    post.aiDrafted = false;
  }

  post.status = to;
  await post.save();
  await recordRevision(post, { actor, note: `status → ${to}` });
  return post;
}

export async function listRevisions(postId) {
  // `createdAt` alone has millisecond resolution: two revisions written in
  // the same tick (create → save → save happens easily under test load) sort
  // in no guaranteed order. ObjectIds are monotonic within a process, so
  // `_id` breaks the tie in actual insertion order.
  return BlogPostRevision.find({ postId }).sort({ createdAt: -1, _id: -1 });
}

export async function restoreRevision({ postId, revisionId, actor }) {
  const post = await BlogPost.findById(postId);
  if (!post) throw fail('Post not found', 404);
  assertCanTouchLive(post, actor);
  const revision = await BlogPostRevision.findOne({ _id: revisionId, postId });
  if (!revision) throw fail('Revision not found', 404);

  // Content comes back; liveness does not. Restoring an old revision must
  // never republish a post as a side effect. Nor does the URL: the slug only
  // ever moves when someone asks for it by name (see savePost). Restoring it
  // would silently rename a live post, and throw a raw E11000 if another
  // post has since taken the old slug.
  applyWritable(post, { ...revision.snapshot, slug: undefined });
  await assertMeetsLivePolicy(post);
  await post.save();
  await recordRevision(post, { actor, note: `restored revision ${revisionId}` });
  return post;
}
