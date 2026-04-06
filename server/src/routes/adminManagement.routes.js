import { Router } from 'express';
import { requirePermission } from '../middleware/auth.middleware.js';
import {
  listAdmins,
  createAdmin,
  deactivateAdmin,
  resetAdminPassword,
} from '../controllers/adminManagement.controller.js';

const router = Router();

router.get('/', ...requirePermission('admin_management'), listAdmins);
router.post('/', ...requirePermission('admin_management'), createAdmin);
router.patch('/:id/deactivate', ...requirePermission('admin_management'), deactivateAdmin);
router.patch('/:id/reset-password', ...requirePermission('admin_management'), resetAdminPassword);

export default router;
