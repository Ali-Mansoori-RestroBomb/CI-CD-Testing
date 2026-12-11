import express from 'express';
import { requireOwnerOrManager, requireTableMapOrBilling } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as customerController from '../controllers/customer.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'customerId'));

router.get('/:restaurantId/customers', requireOwnerOrManager, requireActivePlan, customerController.listCustomers);
router.get('/:restaurantId/customers/export', requireOwnerOrManager, requireActivePlan, customerController.exportCustomers);
// Recognition + type-ahead for POS/settle capture — static paths, MUST precede /:customerId. Order-taking staff.
router.get('/:restaurantId/customers/by-phone', requireTableMapOrBilling, customerController.lookupByPhone);
router.get('/:restaurantId/customers/search', requireTableMapOrBilling, customerController.searchCustomers);
router.get('/:restaurantId/customers/:customerId', requireOwnerOrManager, requireActivePlan, customerController.getCustomerDetail);
router.patch('/:restaurantId/customers/:customerId', requireOwnerOrManager, requireActivePlan, customerController.updateCustomer);
router.post('/:restaurantId/customers/:customerId/notes', requireOwnerOrManager, requireActivePlan, customerController.addCustomerNote);
router.get('/:restaurantId/customers/:customerId/loyalty', requireOwnerOrManager, requireActivePlan, requirePlanFeature('loyaltyProgram'), customerController.getCustomerLoyalty);
router.post('/:restaurantId/customers/:customerId/loyalty/adjust', requireOwnerOrManager, requireActivePlan, requirePlanFeature('loyaltyProgram'), customerController.adjustCustomerLoyalty);

export default router;
