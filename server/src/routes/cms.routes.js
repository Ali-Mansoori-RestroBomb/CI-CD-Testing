import express from 'express';
import { requirePermission } from '../middleware/auth.middleware.js';
import * as cms from '../controllers/cms.controller.js';

const router = express.Router();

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
router.get('/build/latest', ...write(), cms.getLatestBuild);
router.get('/releases', ...write(), cms.listReleases);
router.post('/releases/:name/rollback', ...write(), cms.rollback);

export default router;
