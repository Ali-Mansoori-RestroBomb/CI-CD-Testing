import * as posts from '../services/blogPost.service.js';
import * as builds from '../services/siteBuild.service.js';
import BlogPost from '../models/BlogPost.js';

const LIST_FIELDS = '-body';

/**
 * Map a thrown service error onto a status code. PolicyError carries the
 * violations an editor needs to fix. Every other business error is tagged
 * with `err.status` at its throw site in blogPost.service.js — an untagged
 * error is genuinely unexpected, so it goes to `next()` and the global
 * handler logs it, alerts, and masks it in prod rather than leaking raw
 * internals to the client.
 */
function sendError(res, next, err) {
  if (err.name === 'PolicyError') {
    return res.status(422).json({
      error: 'Post does not meet publishing policy',
      violations: err.violations,
    });
  }
  if (err.status) return res.status(err.status).json({ error: err.message });
  return next(err);
}

export async function listPosts(req, res, next) {
  try {
    const filter = req.query.status ? { status: req.query.status } : {};
    const rows = await BlogPost.find(filter).select(LIST_FIELDS).sort({ updatedAt: -1 }).lean();
    res.json({ posts: rows });
  } catch (err) { next(err); }
}

export async function getPost(req, res, next) {
  try {
    const post = await BlogPost.findById(req.params.id).lean();
    if (!post) return res.status(404).json({ error: 'Post not found' });
    res.json({ post });
  } catch (err) { next(err); }
}

export async function createPost(req, res, next) {
  try {
    const post = await posts.createPost({ data: req.body, actor: req.user });
    res.status(201).json({ post });
  } catch (err) { sendError(res, next, err); }
}

export async function updatePost(req, res, next) {
  try {
    const post = await posts.savePost({
      postId: req.params.id,
      data: req.body,
      actor: req.user,
      note: req.body.note || '',
    });
    res.json({ post });
  } catch (err) { sendError(res, next, err); }
}

export async function transitionPost(req, res, next) {
  try {
    const { to } = req.body;
    if (!['draft', 'in_review', 'published'].includes(to)) {
      return res.status(400).json({ error: `"${to}" is not a status a post can be moved to` });
    }

    // Capture the status before the move: a rebuild is only owed when what
    // the live site serves actually changes. `in_review → draft` (rejecting
    // a submission that was never live) must not pay for one.
    const before = await BlogPost.findById(req.params.id).select('status').lean();
    const wasPublished = before?.status === 'published';

    const post = await posts.transition({ postId: req.params.id, to, actor: req.user });

    let build = null;
    if (to === 'published' || (to === 'draft' && wasPublished)) {
      build = await builds.enqueueBuild({
        triggeredBy: req.user?.id,
        reason: `${to === 'published' ? 'published' : 'unpublished'} ${post.slug}`,
      });
    }
    res.json({ post, build });
  } catch (err) { sendError(res, next, err); }
}

export async function listRevisions(req, res, next) {
  try {
    const revisions = await posts.listRevisions(req.params.id);
    res.json({ revisions });
  } catch (err) { sendError(res, next, err); }
}

export async function restoreRevision(req, res, next) {
  try {
    const post = await posts.restoreRevision({
      postId: req.params.id,
      revisionId: req.params.revisionId,
      actor: req.user,
    });
    res.json({ post });
  } catch (err) { sendError(res, next, err); }
}

export async function getLatestBuild(req, res, next) {
  try {
    res.json({ build: await builds.latestBuild() });
  } catch (err) { next(err); }
}
