import { Router } from 'express';
import * as ctrl from '../controllers/notification.controller.js';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';

const router = Router({ mergeParams: true });

router.get('/', requireOwnerOrManager, ctrl.list);
router.patch('/:id/read', requireOwnerOrManager, ctrl.read);
router.post('/read-all', requireOwnerOrManager, ctrl.readAll);

export default router;
