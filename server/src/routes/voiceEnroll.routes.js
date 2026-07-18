import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { listEnrollments, addEnrollment, deleteEnrollment } from '../controllers/voiceEnroll.controller.js';

const router = express.Router();

// Voice biometric enrollments (owner/manager). Mounted under /api/v1/restaurants.
router.get('/me/voice/enrollments', requireOwnerOrManager, listEnrollments);
router.post('/me/voice/enrollments', requireOwnerOrManager, addEnrollment);
router.delete('/me/voice/enrollments/:id', requireOwnerOrManager, deleteEnrollment);

export default router;
