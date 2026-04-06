import { Router } from 'express';
import { requireOwner } from '../middleware/auth.middleware.js';
import {
  listSessions,
  revokeSession,
  revokeAllSessionsForUser,
} from '../controllers/sessions.controller.js';

const router = Router();

router.get('/', requireOwner, listSessions);
router.delete('/:sessionId', requireOwner, revokeSession);
router.delete('/', requireOwner, revokeAllSessionsForUser);

export default router;
