import express from 'express';
import { requireOwner, requireRestaurant } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import * as qsrAiController from '../controllers/qsrAi.controller.js';

const router = express.Router();

router.get('/me/ai/menu-insights', requireOwner, requireActivePlan, requirePlanFeature('menuInsights'), qsrAiController.getMenuInsights);
router.get('/me/ai/combo-suggestions', requireOwner, requireActivePlan, requirePlanFeature('comboSuggester'), qsrAiController.getComboSuggestions);
router.get('/me/ai/peak-hour-alerts', requireOwner, requireActivePlan, requirePlanFeature('peakHourAlerts'), qsrAiController.getPeakHourAlerts);
router.get('/me/ai/pricing-hints', requireOwner, requireActivePlan, requirePlanFeature('dynamicPricingHints'), qsrAiController.getDynamicPricingHints);
router.get('/me/ai/tree-analytics', requireOwner, requireActivePlan, requirePlanFeature('decisionTreeOptimizer'), qsrAiController.getTreeAnalytics);
router.get('/me/ai/reorder-intelligence', requireOwner, requireActivePlan, requirePlanFeature('reorderIntelligence'), qsrAiController.getReorderIntelligence);

export default router;
