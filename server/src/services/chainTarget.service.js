import { FINANCE_METRICS, financeMetric } from '../config/financeMetrics.js';

const r2 = (n) => Math.round((n || 0) * 100) / 100;

/**
 * Inclusive count of IST dates in a P&L range.
 *
 * Parsed as UTC midnight on both ends so the subtraction is a whole number of
 * days regardless of the process timezone. IST has no DST, so there is no hour
 * to lose. Anything malformed or inverted falls back to 1 — a money target
 * must never be scaled by zero, which would declare every branch a winner.
 */
export function daysInRange(from, to) {
  if (!from) return 1;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to || from}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 1;
  return Math.round((b - a) / 86400000) + 1;
}

/**
 * Which target applies to one branch, per metric.
 *
 * Two passes rather than one, so a branch override wins regardless of the order
 * Mongo hands the documents back. A single pass would make the answer depend on
 * insertion order, which is the kind of bug that only shows up on one customer's
 * data.
 *
 * Rows whose `value` is null are proposals nobody has approved. They annotate
 * nothing.
 */
export function resolveTargets(rows, restaurantId) {
  const out = new Map();
  const rid = restaurantId ? String(restaurantId) : null;
  const live = (rows || []).filter((t) => t && t.value !== null && t.value !== undefined);

  for (const t of live) {
    if (t.scope === 'chain') out.set(t.metric, { value: t.value, source: 'chain' });
  }
  for (const t of live) {
    if (t.scope === 'branch' && rid && String(t.restaurantId) === rid) {
      out.set(t.metric, { value: t.value, source: 'branch' });
    }
  }
  return out;
}

/** One branch row's verdicts. Metrics with no actual on the row are skipped. */
export function targetsForRow(row, resolved, days) {
  const out = {};
  for (const [metric, { value, source }] of resolved) {
    const def = financeMetric(metric);
    if (!def) continue;
    const actual = row?.[metric];
    if (typeof actual !== 'number') continue;

    const target = def.kind === 'money' ? r2(value * days) : value;
    const entry = {
      target,
      actual,
      met: def.direction === 'min' ? actual >= target : actual <= target,
      direction: def.direction,
      kind: def.kind,
      source,
    };
    if (def.kind === 'money') entry.perDay = value;
    out[metric] = entry;
  }
  return out;
}

/**
 * The chain-total verdicts.
 *
 * @param {object[]} blocks per-branch target blocks, LIVE branches only
 * @param {object} combinedRow the chain totals
 */
export function combinedTargets(blocks, combinedRow) {
  const out = {};
  const total = (blocks || []).length;

  for (const def of FINANCE_METRICS) {
    const present = (blocks || []).map((b) => b?.[def.key]).filter(Boolean);
    const actual = combinedRow?.[def.key];
    if (!present.length || typeof actual !== 'number') continue;

    // Partial coverage gets no verdict. The chain total is computed over EVERY
    // live branch, so measuring it against a target covering only some of them
    // flatters the chain by exactly the branches nobody set a target for — a
    // chain "beating" its revenue target on revenue from outlets that were
    // never in it. Report the gap; let the UI say so.
    if (present.length < total) {
      out[def.key] = {
        partial: true, coveredBranches: present.length, totalBranches: total,
        direction: def.direction, kind: def.kind,
      };
      continue;
    }

    if (def.kind === 'ratio') {
      const distinct = [...new Set(present.map((e) => e.target))];
      // Never average percentages across branches. The mean of the branch
      // targets is not the chain's target — a revenue-weighted blend would be,
      // and there is no target-weighted revenue to blend with. "Mixed" is
      // honest; an average is a number nobody can act on.
      if (distinct.length > 1) {
        out[def.key] = { mixed: true, direction: def.direction, kind: def.kind };
        continue;
      }
    }

    const target = def.kind === 'money'
      ? r2(present.reduce((sum, e) => sum + e.target, 0))
      : present[0].target;

    out[def.key] = {
      target,
      actual,
      met: def.direction === 'min' ? actual >= target : actual <= target,
      direction: def.direction,
      kind: def.kind,
      coveredBranches: present.length,
      totalBranches: total,
    };
  }
  return out;
}
