import * as svc from '../services/notification.service.js';

export async function list(req, res, next) {
  try {
    const notifications = await svc.listNotifications({
      restaurantId: req.params.restaurantId,
      status: req.query.status,
      limit: Number(req.query.limit) || 50,
    });
    res.json({ notifications });
  } catch (e) { next(e); }
}

export async function read(req, res, next) {
  try {
    await svc.markRead(req.app.get('io'), req.params.id, req.params.restaurantId);
    res.json({ ok: true });
  } catch (e) { next(e); }
}

export async function readAll(req, res, next) {
  try {
    await svc.markAllRead(req.app.get('io'), req.params.restaurantId);
    res.json({ ok: true });
  } catch (e) { next(e); }
}
