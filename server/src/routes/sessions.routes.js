import { Router } from 'express';
import { authenticate, requireOwner } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import {
  listSessions,
  revokeSession,
  revokeAllSessionsForUser,
  logoutSession,
} from '../controllers/sessions.controller.js';

const router = Router();

router.get('/', requireOwner, listSessions);
router.post('/logout', authenticate, logoutSession);
router.delete('/:sessionId', validateObjectId('sessionId'), requireOwner, revokeSession);
router.delete('/', requireOwner, revokeAllSessionsForUser);

export default router;
