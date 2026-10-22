/**
 * Penalty / incentive rules over judged Ops outcomes.
 *
 * The first half is PURE: plain objects in, firings out, no models and no I/O,
 * so the matching rule has exactly one home. `fireRules` at the bottom is the
 * DB half: it loads what `evaluateRule` needs and turns firings into cases.
 */

import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Staff from '../models/Staff.js';
import OpsRule from '../models/OpsRule.js';
import OpsCase from '../models/OpsCase.js';
import OpsOutcome from '../models/OpsOutcome.js';
import { applyCase } from './opsCases.service.js';
import { createNotification } from './notification.service.js';
import { todayYmd } from './opsRecurrence.service.js';
import { getIO } from '../sockets/io.js';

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

function streakFirings(rows, cond, used) {
  const { extend, reset } = STREAKS[cond.kind];
  const byKey = new Map();
  for (const r of rows) {
    const k = sid(r.itemKey);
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

/** How far back a rule looks. Longer than any sensible streak or window. */
const LOOKBACK_DAYS = 60;

/** The outlet's chain, from the denormalised field or the group's branch list. */
async function groupIdOf(restaurantId) {
  const r = await Restaurant.findById(restaurantId, 'groupId').lean();
  if (r?.groupId) return r.groupId;
  const g = await RestaurantGroup.findOne({ 'branches.restaurantId': restaurantId }, '_id').lean();
  return g?._id || null;
}

/** Active rules covering this outlet: its own, plus its chain's that name it or name no outlet. */
async function rulesFor(restaurantId, groupId) {
  const or = [{ restaurantId }];
  if (groupId) {
    or.push({ groupId, $or: [{ restaurantIds: { $size: 0 } }, { restaurantIds: restaurantId }] });
  }
  return OpsRule.find({ isActive: true, $or: or }).lean();
}

/**
 * Evaluate every active rule covering the outlet as of `asOfYmd` and turn each
 * firing into an OpsCase. Re-running is safe: the case is unique on
 * (rule, person, firingKey), so a duplicate-key insert means "already
 * created" and is skipped, not raised.
 *
 * `auto` rules apply at once (the case is born `applied`, then its money is
 * written); `escalate` rules leave a `pending` case and ping the deciders.
 * @returns {Promise<{created:number}>}
 */
export async function fireRules(restaurantId, asOfYmd) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const groupId = await groupIdOf(rid);
  const rules = await rulesFor(rid, groupId);
  if (!rules.length) return { created: 0 };

  const lookbackFrom = addDays(asOfYmd, -LOOKBACK_DAYS);
  let created = 0;

  for (const rule of rules) {
    const startYmd = rule.activeFrom || todayYmd('Asia/Kolkata', rule.createdAt || new Date());
    const fromYmd = startYmd > lookbackFrom ? startYmd : lookbackFrom;
    if (fromYmd > asOfYmd) continue;

    const [outcomes, priorCases] = await Promise.all([
      OpsOutcome.find({ restaurantId: rid, ymd: { $gte: fromYmd, $lte: asOfYmd } }).lean(),
      OpsCase.find({ ruleId: rule._id }, 'staffId status evidence.outcomeId').lean(),
    ]);
    if (!outcomes.length) continue;

    // Waived and reversed cases included: an outcome feeds a rule at most once.
    const usedOutcomeIds = new Set();
    const pendingStaffIds = new Set();
    for (const c of priorCases) {
      for (const e of c.evidence || []) if (e.outcomeId) usedOutcomeIds.add(String(e.outcomeId));
      if (c.status === 'pending') pendingStaffIds.add(String(c.staffId));
    }

    const firings = evaluateRule({ rule, outcomes, usedOutcomeIds, pendingStaffIds, asOfYmd, fromYmd });
    if (!firings.length) continue;

    const managers = new Set(
      (await Staff.find({ _id: { $in: firings.map((f) => f.staffId) }, role: 'manager' }, '_id').lean())
        .map((s) => String(s._id)),
    );

    for (const f of firings) {
      const auto = rule.mode === 'auto';
      const doc = {
        restaurantId: rid,
        groupId: rule.groupId || null,
        ruleId: rule._id,
        ruleName: rule.name,
        effect: rule.effect,
        staffId: f.staffId,
        staffName: f.staffName || '',
        staffRole: f.staffRole || '',
        proposedAmount: rule.amount,
        amount: auto ? rule.amount : null,
        evidence: f.evidence.map((o) => ({ outcomeId: o._id, ymd: o.ymd, label: o.label || '', outcome: o.outcome })),
        windowEnd: f.windowEnd,
        firingKey: f.firingKey,
        status: auto ? 'applied' : 'pending',
        cooOnly: managers.has(String(f.staffId)),
      };

      let c;
      try {
        c = await OpsCase.create(doc);
        created += 1;
      } catch (err) {
        if (err?.code !== 11000) throw err;
        // Already created by an earlier run. An auto case whose money write
        // never landed (crash between the two) is completed here.
        const existing = await OpsCase.findOne({ ruleId: rule._id, staffId: f.staffId, firingKey: f.firingKey });
        if (existing?.status === 'applied' && !existing.adjustmentId) await applyCase(existing._id);
        continue;
      }

      if (auto) {
        await applyCase(c._id);
      } else {
        // A failed bell must not stop judging; the case is already on the Decisions list.
        await createNotification(getIO(), {
          restaurantId: rid,
          type: 'ops_case_pending',
          title: `${rule.effect === 'penalty' ? 'Penalty' : 'Incentive'} to decide: ${c.staffName || 'staff'}`,
          body: `${rule.name} — ₹${rule.amount}`,
          severity: 'warning',
          refType: 'ops_case',
          refId: c._id,
          deepLink: '/ops?tab=decisions',
        }).catch((err) => console.error('[ops-rules] case notification failed', String(c._id), err.message));
      }
    }
  }
  return { created };
}
