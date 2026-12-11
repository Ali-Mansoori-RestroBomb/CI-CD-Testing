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

const values = (v) => ({ seo: v?.seo || null, content: v?.content ?? null, schemaVersion: v?.schemaVersion || 0 });

/**
 * What a preview shows for one page: its draft, where there is one. A draft
 * whose content is null means "no content change" (it was copied from live
 * before the page's wave seeded it), so it shows live's content — the same
 * rule approve follows (sitePage.service.js).
 */
function previewValues(page) {
  const draft = page.draft;
  if (draft.content !== null && draft.content !== undefined) return values(draft);
  return { ...values(draft), content: page.live?.content ?? null, schemaVersion: page.live?.schemaVersion || 0 };
}

/**
 * Every page's SEO and content — what the website's prebuild snapshot reads
 * (website/scripts/fetch-cms-snapshot.mjs). In live mode drafts never appear
 * here. An empty list is valid: every page then renders its code defaults.
 *
 * In preview mode a page shown from its draft also carries its live values
 * as `fallback`. A draft may be unfinished; the prebuild shows live for that
 * page instead of failing everyone's preview over it.
 */
router.get('/pages', verifyBuildToken, async (req, res, next) => {
  try {
    const mode = modeOf(req, res);
    if (!mode) return;
    const rows = await SitePage.find({}).sort({ order: 1 }).lean();
    res.json({
      pages: rows.map((p) => {
        const fromDraft = mode === 'preview' && Boolean(p.draft);
        const page = {
          route: p.route,
          schemaKey: p.schemaKey,
          ...(fromDraft ? previewValues(p) : values(p.live)),
          lastAppliedAt: p.lastAppliedAt || null,
        };
        if (fromDraft) page.fallback = values(p.live);
        return page;
      }),
    });
  } catch (err) { next(err); }
});

export default router;
