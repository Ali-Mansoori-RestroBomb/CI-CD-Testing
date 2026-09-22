import express from 'express';
import { authenticate } from '../middleware/auth.middleware.js';
import { listEnrollments, addEnrollment, deleteEnrollment } from '../controllers/voiceEnroll.controller.js';
import { getPrefs, putPrefs } from '../controllers/voicePrefs.controller.js';

const router = express.Router();

/**
 * Voice biometric enrolments. Mounted under /api/v1/restaurants.
 *
 * ANY signed-in staff member may enrol — that is the point. A chef who cannot
 * record their own voiceprint cannot be told apart from a customer standing at
 * the counter, which is the whole job of the L2 gate. Owner-only enrolment
 * protected exactly one person.
 *
 * Scope is enforced in the controller, not here: staffId comes from the token,
 * a staff member sees and deletes only their own prints, and owner/manager
 * manage the full roster.
 */
router.get('/me/voice/enrollments', authenticate, listEnrollments);
router.post('/me/voice/enrollments', authenticate, addEnrollment);
router.delete('/me/voice/enrollments/:id', authenticate, deleteEnrollment);
// Where Chotu speaks for a person (earpiece / loudspeaker). Any staff, own only
// unless owner/manager — same rule as enrolment.
router.get('/me/voice/prefs', authenticate, getPrefs);
router.put('/me/voice/prefs', authenticate, putPrefs);

export default router;
