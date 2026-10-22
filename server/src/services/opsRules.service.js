/**
 * Penalty / incentive rules over judged Ops outcomes.
 *
 * This first half is PURE: plain objects in, firings out, no models and no I/O,
 * so the matching rule has exactly one home. (Cases and money are built from
 * firings elsewhere in this file.)
 */

const sid = (v) => (v == null ? '' : String(v));
const outcomeId = (o) => sid(o._id || o.id);

function addDays(ymd, delta) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function matchesItems(o, items = {}) {
  switch (items.kind) {
    case 'checklist_line':
      return sid(o.processId) === sid(items.processId) && sid(o.itemKey) === sid(items.lineKey);
    case 'task_standard':
      return sid(o.templateId) === sid(items.templateId);
    case 'category':
      return (o.category || '') === (items.category || '');
    default:
      return true;
  }
}

function firing(rows, windowEnd) {
  const first = rows[0];
  return {
    staffId: first.staffId,
    staffName: first.staffName,
    staffRole: first.role ?? null,
    restaurantId: first.restaurantId,
    evidence: rows,
    windowEnd,
  };
}

// extend: outcome that grows the run; reset: outcome that ends it; anything else is ignored.
const STREAKS = {
  missed_streak: { extend: 'missed', reset: ['done', 'late'] },
  late_streak: { extend: 'late', reset: ['done', 'missed'] },
  done_streak: { extend: 'done', reset: ['late', 'missed'] },
};

function streakFirings(rows, cond, used) {
  const { extend, reset } = STREAKS[cond.kind];
  const byKey = new Map();
  for (const r of rows) {
    const k = sid(r.itemKey);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r);
  }
  const out = [];
  for (const list of byKey.values()) {
    list.sort((a, b) => (a.ymd < b.ymd ? -1 : a.ymd > b.ymd ? 1 : (a.flagNo || 0) - (b.flagNo || 0)));
    let run = [];
    for (const r of list) {
      if (used.has(outcomeId(r))) { run = []; continue; }
      if (r.outcome === extend) {
        run.push(r);
        if (run.length >= cond.n) { out.push(firing(run, r.ymd)); run = []; }
      } else if (reset.includes(r.outcome)) {
        run = [];
      }
    }
  }
  return out;
}

function windowFirings(rows, cond, used, asOfYmd, minYmd) {
  const days = cond.days;
  const out = [];
  for (let k = 0; ; k += 1) {
    const end = addDays(asOfYmd, -k * days);
    const start = addDays(end, -days + 1);
    if (start < minYmd) break; // incomplete window: the data does not reach back that far
    const inWin = rows.filter((r) => r.ymd >= start && r.ymd <= end && !used.has(outcomeId(r)));
    if (!inWin.length) continue;
    if (cond.kind === 'missed_count') {
      const missed = inWin.filter((r) => r.outcome === 'missed');
      if (missed.length >= cond.n) out.push(firing(missed, end));
    } else {
      const done = inWin.filter((r) => r.outcome === 'done' || r.outcome === 'late').length;
      const rate = Math.round((100 * done) / inWin.length);
      const hit = cond.kind === 'rate_below' ? rate < cond.rate : rate >= cond.rate;
      if (hit) out.push(firing(inWin, end));
    }
  }
  return out;
}

/**
 * @returns {{staffId, staffName, staffRole, restaurantId, evidence:object[], windowEnd:string}[]}
 */
export function evaluateRule({ rule, outcomes = [], usedOutcomeIds = new Set(), pendingStaffIds = new Set(), asOfYmd }) {
  const cond = rule.condition || {};
  const roles = rule.roles || [];
  const eligible = outcomes.filter((o) => (
    !o.unowned && o.staffId && o.ymd <= asOfYmd
    && !pendingStaffIds.has(sid(o.staffId))
    && (!roles.length || roles.includes(o.role))
    && matchesItems(o, rule.items)
  ));
  if (!eligible.length) return [];

  const byStaff = new Map();
  for (const o of eligible) {
    const k = sid(o.staffId);
    if (!byStaff.has(k)) byStaff.set(k, []);
    byStaff.get(k).push(o);
  }
  const minYmd = eligible.reduce((m, o) => (o.ymd < m ? o.ymd : m), eligible[0].ymd);

  const out = [];
  for (const rows of byStaff.values()) {
    if (STREAKS[cond.kind]) out.push(...streakFirings(rows, cond, usedOutcomeIds));
    else if (cond.days > 0) out.push(...windowFirings(rows, cond, usedOutcomeIds, asOfYmd, minYmd));
  }
  return out;
}
