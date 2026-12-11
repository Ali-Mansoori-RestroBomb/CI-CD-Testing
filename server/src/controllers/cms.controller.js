import { join, basename } from 'node:path';
import { readlink } from 'node:fs/promises';
import * as posts from '../services/blogPost.service.js';
import * as builds from '../services/siteBuild.service.js';
import * as release from '../services/siteRelease.js';
import { canPublish } from '../services/blogPost.service.js';
import { draftPost } from '../services/blogDraft.service.js';
import BlogPost from '../models/BlogPost.js';
import { previewUrl } from '../utils/previewUrl.js';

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

/**
 * An edit that lands on a post already `published` ships now. Otherwise the
 * change sits on the document until some *unrelated* publish elsewhere
 * enqueues a rebuild and carries it out — with nobody having decided that
 * specific edit should go live. A save that leaves a post out of `published`
 * enqueues nothing; the transition into `published` already owns that.
 */
async function enqueueBuildIfLive(post, actor) {
  if (post.status !== 'published') return null;
  return builds.enqueueBuild({
    triggeredBy: actor?.id,
    reason: `updated live post ${post.slug}`,
  });
}

/** The only values `?status=` may take. Anything else — including an
 *  operator object like `status[$ne]=draft` — is refused, never queried. */
const LIST_STATUSES = ['draft', 'in_review', 'published'];

/** Lean reads skip schema defaults, so a post saved before `aiDrafted`
 *  existed (every migrated post) would otherwise come back without it. */
const withFlags = (post) => ({ ...post, aiDrafted: !!post.aiDrafted });

export async function listPosts(req, res, next) {
  try {
    const { status } = req.query;
    if (status !== undefined && !LIST_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${LIST_STATUSES.join(', ')}` });
    }
    const filter = status ? { status } : {};
    const rows = await BlogPost.find(filter).select(LIST_FIELDS).sort({ updatedAt: -1 }).lean();
    res.json({ posts: rows.map(withFlags), viewer: { canPublish: canPublish(req.user) } });
  } catch (err) { next(err); }
}

export async function getPost(req, res, next) {
  try {
    const post = await BlogPost.findById(req.params.id).lean();
    if (!post) return res.status(404).json({ error: 'Post not found' });
    res.json({
      post: withFlags(post),
      viewer: { canPublish: canPublish(req.user) },
      // Where the post shows while it is in review (spec, "Preview builds").
      previewUrl: previewUrl(`/blog/${post.slug}`),
    });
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
    res.json({ post, build: await enqueueBuildIfLive(post, req.user) });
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
    } else if (to === 'in_review') {
      // A post waiting for review is shown on the preview site, which only
      // changes when a preview build runs. The live site is untouched.
      build = await builds.enqueueBuild({
        kind: 'preview',
        triggeredBy: req.user?.id,
        reason: `preview post ${post.slug}`,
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
    res.json({ post, build: await enqueueBuildIfLive(post, req.user) });
  } catch (err) { sendError(res, next, err); }
}

/**
 * The live site's latest build and the preview site's, separately. The
 * newest build of either kind would let a failed preview hide a failed live
 * build, and "the site is still showing the previous version" is only true
 * of a live one.
 */
export async function getLatestBuild(req, res, next) {
  try {
    const [build, preview] = await Promise.all([
      builds.latestBuild({ kind: 'live' }),
      builds.latestBuild({ kind: 'preview' }),
    ]);
    res.json({ build, preview });
  } catch (err) { next(err); }
}

/** Release names are directory names we generate; nothing else is valid. */
const RELEASE_NAME = /^[0-9]{8}-[0-9]{6}$|^r[0-9]+$/;

function releasePaths() {
  const websiteDir = process.env.WEBSITE_DIR || join(process.cwd(), '..', 'website');
  return {
    releasesDir: process.env.WEBSITE_RELEASES_DIR || join(websiteDir, 'releases'),
    currentLink: process.env.WEBSITE_CURRENT_LINK || join(websiteDir, 'current'),
  };
}

export async function listReleases(req, res, next) {
  try {
    const { releasesDir, currentLink } = releasePaths();
    const names = await release.listReleases(releasesDir);
    const live = await readlink(currentLink).catch(() => '');
    // Compare by basename, not by full joined path: the runner that writes
    // `current` and this API server each build `releasesDir` independently
    // from their own env/cwd, so the stored symlink target and a `join(...)`
    // built here are not reliably the same string even for the same
    // directory. basename is the one representation both sides agree on.
    const liveName = live ? basename(live) : '';
    res.json({
      releases: names.map((name) => ({ name, current: liveName === name })),
    });
  } catch (err) { next(err); }
}

export async function rollback(req, res, next) {
  try {
    if (!canPublish(req.user)) {
      return res.status(403).json({ error: 'You do not have permission to roll back the site' });
    }
    const { name } = req.params;
    if (!RELEASE_NAME.test(name)) {
      return res.status(400).json({ error: 'That is not a release name' });
    }
    // No pre-check that the release exists: that would reopen a
    // check-then-act gap where a concurrent publish's prune deletes it
    // between the check and the swap. rollbackTo does its existence check
    // inside the lease for exactly this reason — let it throw and map that.
    const { releasesDir, currentLink } = releasePaths();
    const path = await release.rollbackTo({ releasesDir, currentLink, name });
    res.json({ release: { name, path } });
  } catch (err) {
    sendError(res, next, err);
  }
}

export async function draftWithAi(req, res, next) {
  try {
    const post = await BlogPost.findById(req.params.id).lean();
    if (!post) return res.status(404).json({ error: 'Post not found' });
    // Draft with AI is an action on a new post, not a way to rewrite one
    // already in flight. The check comes before the model is called: no
    // budget spent, no API call made, for a post it was never going to save
    // over anyway.
    if (post.status !== 'draft') {
      return res.status(409).json({ error: 'Draft with AI only works on a post that is still a draft' });
    }

    const draft = await draftPost({
      title: req.body.title || post.title,
      keywords: req.body.keywords || post.keywords,
      category: req.body.category || post.category,
    });

    const saved = await posts.savePost({
      postId: req.params.id,
      data: draft,
      actor: req.user,
      note: 'AI draft',
      aiGenerated: true,
    });
    res.json({ post: saved });
  } catch (err) { sendError(res, next, err); }
}
