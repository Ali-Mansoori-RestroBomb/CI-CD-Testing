import Alert from '../models/Alert.js';
import { parsePagination, paginated } from '../utils/pagination.js';

/** GET /superadmin/alerts */
export async function listAlerts(req, res, next) {
  try {
    const { includeDismissed } = req.query;
    const filter = includeDismissed === 'true' ? {} : { dismissedBy: null };

    const { page, limit, skip } = parsePagination(req.query);

    // Critical alerts must always surface above warnings for triage. The old code fetched
    // up to 200 rows sorted by createdAt then re-sorted them in JS (critical first, then by
    // createdAt within each severity). 'critical' < 'warning' lexicographically, so a plain
    // ascending sort on severity reproduces that grouping directly in Mongo instead of
    // pulling a whole page into memory to re-sort it.
    const sort = { severity: 1, createdAt: -1 };

    const [total, items] = await Promise.all([
      Alert.countDocuments(filter),
      Alert.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    ]);

    res.json(paginated(items, total, { page, limit }));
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
