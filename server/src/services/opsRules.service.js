/**
 * Penalty / incentive rules over judged Ops outcomes.
 *
 * This file is PURE: plain objects in, firings out, no models and no I/O,
 * so the matching rule has exactly one home. The DB half (`fireRules`, which
 * loads what this needs and turns firings into cases) is opsFire.service.js.
 */

const sid = (v) => (v == null ? '' : String(v));
const outcomeId = (o) => sid(o._id || o.id);
const norm = (v) => String(v ?? '').trim().toLowerCase();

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
      // Chain rules type the category as free text; outlet keys are lower-case.
      return norm(o.category) === norm(items.category);
    default:
      return true;
  }
}

function firing(rows, windowEnd, firingKey) {
  const first = rows[0];
  return {
    staffId: first.staffId,
    staffName: first.staffName,
    staffRole: first.role ?? null,
    restaurantId: first.restaurantId,
    evidence: rows,
    windowEnd,
    firingKey,
  };
}

// extend: outcome that grows the run; reset: outcome that ends it; anything else is ignored.
const STREAKS = {
  missed_streak: { extend: 'missed', reset: ['done', 'late'] },
  late_streak: { extend: 'late', reset: ['done', 'missed'] },
  done_streak: { extend: 'done', reset: ['late', 'missed'] },
};

// A repeating task is materialised as a NEW OpsTask each day, so a task row's
// itemKey (the task's own _id) never repeats; its series is the template. A
// checklist line (templateId null) keeps its stable line key.
const seriesKey = (r) => (r.templateId ? `tpl:${sid(r.templateId)}` : sid(r.itemKey));

function streakFirings(rows, cond, used) {
  const { extend, reset } = STREAKS[cond.kind];
  const byKey = new Map();
  for (const r of rows) {
    const k = seriesKey(r);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r);
  }
  const out = [];
  for (const [k, list] of byKey) {
    list.sort((a, b) => (a.ymd < b.ymd ? -1 : a.ymd > b.ymd ? 1 : (a.flagNo || 0) - (b.flagNo || 0)));
    let run = [];
    for (const r of list) {
      if (used.has(outcomeId(r))) { run = []; continue; }
      if (r.outcome === extend) {
        run.push(r);
        if (run.length >= cond.n) { out.push(firing(run, r.ymd, `${r.ymd}|${k}`)); run = []; }
      } else if (reset.includes(r.outcome)) {
        run = [];
      }
    }
  }
  return out;
}

const dayNo = (ymd) => Math.floor(Date.parse(`${ymd}T00:00:00Z`) / 864e5);
const dayYmd = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const MAX_BLOCKS = 400;

/**
 * Fixed blocks on an epoch-aligned grid, so the same block is the same block on
 * every nightly call. A block holding ANY used outcome is skipped whole.
 */
function windowFirings(rows, cond, used, asOfYmd, fromYmd) {
  const days = cond.days;
  const asOfDay = dayNo(asOfYmd);
  const fromDay = dayNo(fromYmd);
  const out = [];
  let blocks = 0;
  for (let b = Math.floor(asOfDay / days); b * days >= fromDay && blocks < MAX_BLOCKS; b -= 1) {
    const startDay = b * days;
    const endDay = startDay + days - 1;
    if (endDay > asOfDay) continue; // not complete yet
    blocks += 1;
    const start = dayYmd(startDay);
    const end = dayYmd(endDay);
    const inWin = rows.filter((r) => r.ymd >= start && r.ymd <= end);
    if (!inWin.length || inWin.some((r) => used.has(outcomeId(r)))) continue;
    const key = `${start}..${end}`;
    if (cond.kind === 'missed_count') {
      const missed = inWin.filter((r) => r.outcome === 'missed');
      if (missed.length >= cond.n) out.push(firing(missed, end, key));
    } else {
      const done = inWin.filter((r) => r.outcome === 'done' || r.outcome === 'late').length;
      const owed = inWin.length;
      const hit = cond.kind === 'rate_below' ? 100 * done < cond.rate * owed : 100 * done >= cond.rate * owed;
      if (hit) out.push(firing(inWin, end, key));
    }
  }
  return out;
}

const isInt = (v) => Number.isInteger(v);

function validCondition(c = {}) {
  if (STREAKS[c.kind]) return isInt(c.n) && c.n >= 1;
  if (c.kind === 'missed_count') return isInt(c.n) && c.n >= 1 && isInt(c.days) && c.days >= 1 && c.days <= 366;
  if (c.kind === 'rate_below' || c.kind === 'rate_at_least') {
    return isInt(c.days) && c.days >= 1 && c.days <= 366 && Number.isFinite(c.rate) && c.rate >= 0 && c.rate <= 100;
  }
  return false;
}

/**
 * `fromYmd` = max(look-back start, rule.activeFrom), computed by the caller;
 * older outcomes are ignored by every kind.
 * @returns {{staffId, staffName, staffRole, restaurantId, evidence:object[], windowEnd:string, firingKey:string}[]}
 */
export function evaluateRule({ rule, outcomes = [], usedOutcomeIds = new Set(), pendingStaffIds = new Set(), asOfYmd, fromYmd }) {
  const cond = rule.condition || {};
  if (!validCondition(cond) || !asOfYmd || !fromYmd) return [];
  const roles = rule.roles || [];
  const eligible = outcomes.filter((o) => (
    !o.unowned && o.staffId && o.ymd <= asOfYmd && o.ymd >= fromYmd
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

  const out = [];
  for (const rows of byStaff.values()) {
    if (STREAKS[cond.kind]) out.push(...streakFirings(rows, cond, usedOutcomeIds));
    else out.push(...windowFirings(rows, cond, usedOutcomeIds, asOfYmd, fromYmd));
  }
  return out;
}

