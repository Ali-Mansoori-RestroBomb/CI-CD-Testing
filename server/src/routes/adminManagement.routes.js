import { Router } from 'express';
import { requireRootAdmin } from '../middleware/auth.middleware.js';
import {
  listAdmins,
  createAdmin,
  deactivateAdmin,
  resetAdminPassword,
} from '../controllers/adminManagement.controller.js';

const router = Router();

router.get('/', requireRootAdmin, listAdmins);
router.post('/', requireRootAdmin, createAdmin);
router.patch('/:id/deactivate', requireRootAdmin, deactivateAdmin);
router.patch('/:id/reset-password', requireRootAdmin, resetAdminPassword);

export default router;
