import express from 'express';
import { requireOwner } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import * as comboTemplateController from '../controllers/comboTemplate.controller.js';

const router = express.Router();

router.get('/me/combo-templates', requireOwner, requireActivePlan, comboTemplateController.listComboTemplates);
router.post('/me/combo-templates', requireOwner, requireActivePlan, requirePlanFeature('buildYourCombo'), comboTemplateController.createComboTemplate);
router.patch('/me/combo-templates/:id', requireOwner, requireActivePlan, requirePlanFeature('buildYourCombo'), comboTemplateController.updateComboTemplate);
router.delete('/me/combo-templates/:id', requireOwner, requireActivePlan, requirePlanFeature('buildYourCombo'), comboTemplateController.deleteComboTemplate);

export default router;
