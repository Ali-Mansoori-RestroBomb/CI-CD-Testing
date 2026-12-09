import * as svc from '../services/notification.service.js';
import { mergeNotificationSettings } from '../utils/notificationDefaults.js';
import Restaurant from '../models/Restaurant.js';

export async function list(req, res, next) {
  try {
    const notifications = await svc.listNotifications({
      restaurantId: req.params.restaurantId,
      status: req.query.status,
      limit: Number(req.query.limit) || 50,
      // Required: hides rows whose audience excludes the caller (e.g. a
      // penalty case about a manager, which only the owner may see).
      role: req.user?.role || 'none',
    });
    res.json({ notifications });
  } catch (e) { next(e); }
}

export async function read(req, res, next) {
  try {
    await svc.markRead(req.app.get('io'), req.params.id, req.params.restaurantId, req.user?.role || 'none');
    res.json({ ok: true });
  } catch (e) { next(e); }
}

export async function readAll(req, res, next) {
  try {
    await svc.markAllRead(req.app.get('io'), req.params.restaurantId, req.user?.role || 'none');
    res.json({ ok: true });
  } catch (e) { next(e); }
}

export async function getSettings(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('settings.notifications').lean();
    res.json({ settings: mergeNotificationSettings(r?.settings?.notifications) });
  } catch (e) { next(e); }
}

export async function patchSettings(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId);
    const current = r.settings.notifications || {};
    const existingTypes = current.types || {};
    const patchTypes = req.body.types || {};
    const mergedTypes = { ...existingTypes };
    for (const [k, v] of Object.entries(patchTypes)) {
      mergedTypes[k] = { ...(existingTypes[k] || {}), ...(v || {}) };
    }
    const nextSettings = { ...current, types: mergedTypes };
    if (typeof req.body.muteAll === 'boolean') nextSettings.muteAll = req.body.muteAll;
    r.settings.notifications = nextSettings;
    r.markModified('settings.notifications');
    await r.save();
    res.json({ settings: mergeNotificationSettings(r.settings.notifications) });
  } catch (e) { next(e); }
}
