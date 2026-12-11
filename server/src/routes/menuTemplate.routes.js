import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import * as menuTemplateController from '../controllers/menuTemplate.controller.js';

const router = express.Router();

router.get('/me/menu-templates', requireOwnerOrManager, menuTemplateController.listTemplates);
router.get('/me/menu-templates/:templateId', requireOwnerOrManager, menuTemplateController.getTemplate);

export default router;
