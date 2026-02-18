import express from 'express';
import * as authController from '../controllers/auth.controller.js';

const router = express.Router();

router.post('/register', authController.register);
router.post('/login', authController.login);
router.post('/forgot-password', authController.requestPasswordReset);
router.post('/reset-password', authController.resetPasswordWithOtp);
router.post('/superadmin/login', authController.superadminLogin);
router.post('/kitchen/login', authController.kitchenLogin);

export default router;
