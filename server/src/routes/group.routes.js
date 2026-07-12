import { Router } from 'express';
import { requireGroupOwner, authenticate } from '../middleware/auth.middleware.js';
import { getGroupMe, enterBranch, getGroupSummary, resumeGroup } from '../controllers/group.controller.js';

const router = Router();

router.get('/group/me', ...requireGroupOwner, getGroupMe);
router.post('/group/branches/:rid/enter', ...requireGroupOwner, enterBranch);
router.get('/group/summary', ...requireGroupOwner, getGroupSummary);
router.post('/group/resume', authenticate, resumeGroup);

export default router;
