import express from 'express';
import { staffAppGate } from '../middleware/staffApp.middleware.js';
import * as staffApp from '../controllers/staffApp.controller.js';

const router = express.Router();

router.get('/:restaurantId/staff-app/me', ...staffAppGate(), staffApp.me);

export default router;
