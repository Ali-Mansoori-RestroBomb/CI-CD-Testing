import * as posts from '../services/blogPost.service.js';
import * as builds from '../services/siteBuild.service.js';
import BlogPost from '../models/BlogPost.js';

const LIST_FIELDS = '-body';
const BUILD_TRIGGERING = new Set(['published', 'draft']);

/**
 * Map a thrown service error onto a status code. PolicyError carries the
 * violations an editor needs to fix; a permission refusal is 403 rather than a
 * generic failure so the UI can say something useful.
 */
function sendError(res, err) {
  if (err.name === 'PolicyError') {
    return res.status(422).json({
      error: 'Post does not meet publishing policy',
      violations: err.violations,
    });
  }
  if (/permission/i.test(err.message)) return res.status(403).json({ error: err.message });
  if (/not found/i.test(err.message)) return res.status(404).json({ error: err.message });
  return res.status(400).json({ error: err.message });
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
  } catch (err) { sendError(res, err); }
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
  } catch (err) { sendError(res, err); }
}

export async function transitionPost(req, res, next) {
  try {
    const { to } = req.body;
    if (!['draft', 'in_review', 'published'].includes(to)) {
      return res.status(400).json({ error: `"${to}" is not a status a post can be moved to` });
    }
    const post = await posts.transition({ postId: req.params.id, to, actor: req.user });

    // Publishing and unpublishing both change what the site should serve.
    let build = null;
    if (BUILD_TRIGGERING.has(to)) {
      build = await builds.enqueueBuild({
        triggeredBy: req.user?.id,
        reason: `${to === 'published' ? 'published' : 'unpublished'} ${post.slug}`,
      });
    }
    res.json({ post, build });
  } catch (err) { sendError(res, err); }
}

export async function listRevisions(req, res, next) {
  try {
    const revisions = await posts.listRevisions(req.params.id);
    res.json({ revisions });
  } catch (err) { sendError(res, err); }
}

export async function restoreRevision(req, res, next) {
  try {
    const post = await posts.restoreRevision({
      postId: req.params.id,
      revisionId: req.params.revisionId,
      actor: req.user,
    });
    res.json({ post });
  } catch (err) { sendError(res, err); }
}

export async function getLatestBuild(req, res, next) {
  try {
    res.json({ build: await builds.latestBuild() });
  } catch (err) { next(err); }
}
