/**
 * connectFunnel.controller.js
 *
 * Superadmin endpoint: GET /api/v1/superadmin/connect/funnel?from=&to=
 *
 * Returns the PRD activation-funnel metrics from ConnectAuditLog:
 *  - consented: distinct restaurants with `consent.received`
 *  - imported: distinct restaurants with `import.start`
 *  - importCompleted: distinct restaurants with `import.completed`
 *  - activated: distinct restaurants with `connect.activation`
 *  - activationRate: activated / importCompleted (null when denom = 0)
 *  - timeToActivateMs: { p50, p90, count } from `connect.activation` metadata
 */
import ConnectAuditLog from '../models/ConnectAuditLog.js';

const DEFAULT_WINDOW_DAYS = 30;

/**
 * Parse a date string (ISO or YYYY-MM-DD) and return a Date, or null if invalid.
 */
function parseDate(str) {
  if (!str) return null;
  const d = new Date(str);
  if (isNaN(d.getTime())) return null;
  return d;
}

/**
 * Count distinct restaurantIds that have at least one audit row with the given
 * action within [from, to].
 */
async function distinctRestaurantCount(action, from, to) {
  const ids = await ConnectAuditLog.distinct('restaurantId', {
    action,
    timestamp: { $gte: from, $lte: to },
  });
  return ids.length;
}

/**
 * Compute p50 and p90 from a sorted numeric array. Returns null for each if
 * the array is empty.
 */
function percentiles(sorted) {
  if (!sorted.length) return { p50: null, p90: null };
  const idx50 = Math.floor((sorted.length - 1) * 0.5);
  const idx90 = Math.floor((sorted.length - 1) * 0.9);
  return { p50: sorted[idx50], p90: sorted[idx90] };
}

export async function getFunnelMetrics(req, res) {
  // ── Parse date window ────────────────────────────────────────────────────
  let from;
  let to;

  if (req.query.from) {
    from = parseDate(req.query.from);
    if (!from) {
      return res.status(400).json({
        error: 'Invalid `from` date. Use ISO 8601 or YYYY-MM-DD.',
        code: 'INVALID_DATE_FROM',
      });
    }
  }
  if (req.query.to) {
    to = parseDate(req.query.to);
    if (!to) {
      return res.status(400).json({
        error: 'Invalid `to` date. Use ISO 8601 or YYYY-MM-DD.',
        code: 'INVALID_DATE_TO',
      });
    }
  }

  // Default: last 30 days
  const windowTo = to ?? new Date();
  const windowFrom = from ?? new Date(windowTo.getTime() - DEFAULT_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  // ── Funnel counts (run in parallel) ─────────────────────────────────────
  const [consented, imported, importCompleted, activated] = await Promise.all([
    distinctRestaurantCount('consent.received', windowFrom, windowTo),
    distinctRestaurantCount('import.start', windowFrom, windowTo),
    distinctRestaurantCount('import.completed', windowFrom, windowTo),
    distinctRestaurantCount('connect.activation', windowFrom, windowTo),
  ]);

  // ── Activation rate ──────────────────────────────────────────────────────
  const activationRate = importCompleted === 0 ? null : activated / importCompleted;

  // ── Time-to-activate percentiles ─────────────────────────────────────────
  // Pull metadata.timeToActivateMs from connect.activation rows in the window.
  const activationRows = await ConnectAuditLog.find(
    {
      action: 'connect.activation',
      'metadata.timeToActivateMs': { $type: 'number' },
      timestamp: { $gte: windowFrom, $lte: windowTo },
    },
    { 'metadata.timeToActivateMs': 1 },
  ).lean();

  const sortedMs = activationRows
    .map((r) => r.metadata?.timeToActivateMs)
    .filter((v) => typeof v === 'number')
    .sort((a, b) => a - b);

  const { p50, p90 } = percentiles(sortedMs);

  return res.json({
    window: {
      from: windowFrom.toISOString(),
      to: windowTo.toISOString(),
    },
    funnel: {
      consented,
      imported,
      importCompleted,
      activated,
    },
    activationRate,
    timeToActivateMs: {
      p50,
      p90,
      count: sortedMs.length,
    },
  });
}
