import express from 'express';
import { verifyBuildToken } from '../middleware/buildToken.middleware.js';
import BlogPost from '../models/BlogPost.js';
import SitePage from '../models/SitePage.js';

const router = express.Router();

/**
 * `?mode=live` (the default) is what restrobomb.com renders. `?mode=preview`
 * is what the preview site renders: each page's draft in place of live, and
 * posts waiting for review beside the published ones. Anything else is
 * refused — a typo must never build one site from the other's content.
 */
function modeOf(req, res) {
  const mode = req.query.mode ?? 'live';
  if (mode !== 'live' && mode !== 'preview') {
    res.status(400).json({ error: 'mode must be "live" or "preview"' });
    return null;
  }
  return mode;
}

/**
 * Every post the site shows, bodies included. This is what `next build`
 * reads. Newest first, matching the order the old BLOG_POSTS_LIST produced.
 */
router.get('/posts', verifyBuildToken, async (req, res, next) => {
  try {
    const mode = modeOf(req, res);
    if (!mode) return;
    const statuses = mode === 'preview' ? ['published', 'in_review'] : ['published'];
    const posts = await BlogPost.find({ status: { $in: statuses } })
      .select('-__v')
      .sort({ date: -1 })
      .lean();
    res.json({ posts });
  } catch (err) { next(err); }
});

/**
 * Every page's SEO and content — what the website's prebuild snapshot reads
 * (website/scripts/fetch-cms-snapshot.mjs). In live mode drafts never appear
 * here. An empty list is valid: every page then renders its code defaults.
 */
router.get('/pages', verifyBuildToken, async (req, res, next) => {
  try {
    const mode = modeOf(req, res);
    if (!mode) return;
    const rows = await SitePage.find({}).sort({ order: 1 }).lean();
    res.json({
      pages: rows.map((p) => {
        const source = mode === 'preview' && p.draft ? p.draft : p.live;
        return {
          route: p.route,
          schemaKey: p.schemaKey,
          schemaVersion: source?.schemaVersion || 0,
          seo: source?.seo || null,
          content: source?.content ?? null,
          lastAppliedAt: p.lastAppliedAt || null,
        };
      }),
    });
  } catch (err) { next(err); }
});

export default router;
