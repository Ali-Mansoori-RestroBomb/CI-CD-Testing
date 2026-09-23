import express from 'express';
import { requirePermission, useCmsSession } from '../middleware/auth.middleware.js';
import * as cms from '../controllers/cms.controller.js';
import * as sitePages from '../controllers/sitePages.controller.js';

const router = express.Router();
// Signed in through the CMS app's own cookie, never the dashboard's.
router.use(useCmsSession);

// `content` covers reading and writing. The service refuses a publish from
// someone without `content_publish`, so the route gate stays coarse and the
// finer rule lives in one place.
const write = () => requirePermission('content', 'content_publish');

router.get('/posts', ...write(), cms.listPosts);
router.post('/posts', ...write(), cms.createPost);
router.get('/posts/:id', ...write(), cms.getPost);
router.patch('/posts/:id', ...write(), cms.updatePost);
router.post('/posts/:id/transition', ...write(), cms.transitionPost);
router.get('/posts/:id/revisions', ...write(), cms.listRevisions);
router.post('/posts/:id/revisions/:revisionId/restore', ...write(), cms.restoreRevision);
router.post('/posts/:id/ai-draft', ...write(), cms.draftWithAi);

router.get('/pages', ...write(), sitePages.listPages);
router.get('/pages/:id', ...write(), sitePages.getPage);
router.patch('/pages/:id/draft', ...write(), sitePages.updateDraft);
router.post('/pages/:id/transition', ...write(), sitePages.transitionPage);
router.post('/pages/:id/preview', ...write(), sitePages.requestPreview);
router.get('/pages/:id/revisions', ...write(), sitePages.listRevisions);
router.post('/pages/:id/revisions/:revisionId/restore', ...write(), sitePages.restoreRevision);

// `builds`, not `build`: the site build runner's token-authed feed owns
// /api/v1/cms/build/* (cmsBuild.routes.js), mounted just ahead of this router.
router.get('/builds/latest', ...write(), cms.getLatestBuild);
router.get('/releases', ...write(), cms.listReleases);
router.post('/releases/:name/rollback', ...write(), cms.rollback);

export default router;
