import Alert from '../models/Alert.js';

/** GET /superadmin/alerts */
export async function listAlerts(req, res, next) {
  try {
    const { includeDismissed } = req.query;
    const filter = includeDismissed === 'true' ? {} : { dismissedBy: null };

    const alerts = await Alert.find(filter)
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    // Sort: critical first, then warning
    const sorted = alerts.sort((a, b) => {
      if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });

    res.json(sorted);
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/alerts/count */
export async function getAlertCount(req, res, next) {
  try {
    const count = await Alert.countDocuments({ dismissedBy: null });
    res.json({ count });
  } catch (err) {
    next(err);
  }
}

/** PATCH /superadmin/alerts/:id/dismiss */
export async function dismissAlert(req, res, next) {
  try {
    const alert = await Alert.findByIdAndUpdate(
      req.params.id,
      { $set: { dismissedBy: req.user.id } },
      { new: true }
    ).lean();

    if (!alert) return res.status(404).json({ error: 'Alert not found' });
    res.json(alert);
  } catch (err) {
    next(err);
  }
}
