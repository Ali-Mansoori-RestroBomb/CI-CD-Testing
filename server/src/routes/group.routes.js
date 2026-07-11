import { Router } from 'express';
import { requireGroupOwner } from '../middleware/auth.middleware.js';
import { getGroupMe, enterBranch, getGroupSummary } from '../controllers/group.controller.js';

const router = Router();

router.get('/group/me', ...requireGroupOwner, getGroupMe);
router.post('/group/branches/:rid/enter', ...requireGroupOwner, enterBranch);
router.get('/group/summary', ...requireGroupOwner, getGroupSummary);

export default router;
