import { auditWrite } from '../services/audit.service.js';

export const auditMiddleware = (action) => (req, res, next) => {
  const startedAt = Date.now();
  res.on('finish', () => {
    if (res.statusCode >= 500) return;
    auditWrite({
      restaurantId: req.restaurant?._id ?? req.user?.restaurantId,
      action,
      actorType: req.user ? 'user' : (req.brain ? 'brain' : 'system'),
      actorId: req.user?.id,
      targetEntity: req.auditTargetEntity ?? null,
      targetCount: req.auditTargetCount ?? null,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      metadata: { statusCode: res.statusCode, durationMs: Date.now() - startedAt },
    });
  });
  next();
};
