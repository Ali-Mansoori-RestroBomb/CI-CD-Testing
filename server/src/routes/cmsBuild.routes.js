import express from 'express';
import { verifyBuildToken } from '../middleware/buildToken.middleware.js';
import BlogPost from '../models/BlogPost.js';
import SitePage from '../models/SitePage.js';

const router = express.Router();

/**
 * Every published post, bodies included. This is what `next build` reads.
 * Newest first, matching the order the old BLOG_POSTS_LIST produced.
 */
router.get('/posts', verifyBuildToken, async (req, res, next) => {
  try {
    const posts = await BlogPost.find({ status: 'published' })
      .select('-__v')
      .sort({ date: -1 })
      .lean();
    res.json({ posts });
  } catch (err) { next(err); }
});

/**
 * Every page's LIVE SEO and content — what the website's prebuild snapshot
 * reads (website/scripts/fetch-cms-snapshot.mjs). Drafts never appear here.
 * An empty list is valid: every page then renders its code defaults.
 */
router.get('/pages', verifyBuildToken, async (req, res, next) => {
  try {
    if (req.query.mode !== undefined && req.query.mode !== 'live') {
      return res.status(400).json({ error: 'mode must be "live"' });
    }
    const rows = await SitePage.find({}).sort({ order: 1 }).lean();
    res.json({
      pages: rows.map((p) => ({
        route: p.route,
        schemaKey: p.schemaKey,
        schemaVersion: p.live?.schemaVersion || 0,
        seo: p.live?.seo || null,
        content: p.live?.content ?? null,
        lastAppliedAt: p.lastAppliedAt || null,
      })),
    });
  } catch (err) { next(err); }
});

export default router;
