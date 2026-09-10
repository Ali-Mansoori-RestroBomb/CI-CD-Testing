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
  const result = validateForPublish(post.toObject(), { publishedSlugs: await publishedSlugs() });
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
    if (slug !== post.slug && (await BlogPost.exists({ slug, _id: { $ne: post._id } }))) {
      throw fail(`The slug "${slug}" is already taken by another post`, 400);
    }
    next.slug = slug;
  }

  applyWritable(post, next);
  await assertMeetsLivePolicy(post);
  await post.save();
  await recordRevision(post, { actor, note, aiGenerated });
  return post;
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
    const result = validateForPublish(post.toObject(), { publishedSlugs: await publishedSlugs() });
    if (!result.ok) throw new PolicyError(result.violations);
    if (!post.publishedAt) post.publishedAt = new Date();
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
  // never republish a post as a side effect.
  applyWritable(post, revision.snapshot);
  await assertMeetsLivePolicy(post);
  await post.save();
  await recordRevision(post, { actor, note: `restored revision ${revisionId}` });
  return post;
}
