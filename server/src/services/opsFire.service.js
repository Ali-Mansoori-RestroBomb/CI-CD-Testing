import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Staff from '../models/Staff.js';
import OpsRule from '../models/OpsRule.js';
import OpsCase from '../models/OpsCase.js';
import OpsOutcome from '../models/OpsOutcome.js';
import { evaluateRule } from './opsRules.service.js';
import { applyCase, ensureAdjustment } from './opsCases.service.js';
import { createNotification } from './notification.service.js';
import { todayYmd } from './opsRecurrence.service.js';
import { getIO } from '../sockets/io.js';

/**
 * The DB half of Ops rules: load what the pure `evaluateRule` needs, and turn
 * its firings into OpsCases (and, for auto rules, money).
 */

const addDays = (ymd, delta) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
};

/** How far back a rule looks. Longer than any sensible streak or window. */
const LOOKBACK_DAYS = 60;

/** The outlet's chain, from the denormalised field or the group's branch list. */
async function groupIdOf(restaurantId) {
  const r = await Restaurant.findById(restaurantId, 'groupId').lean();
  if (r?.groupId) return r.groupId;
  const g = await RestaurantGroup.findOne({ 'branches.restaurantId': restaurantId }, '_id').lean();
  return g?._id || null;
}

/** Active rules covering this outlet: its own, plus its chain's that name it or name no outlet.
 *  Chain rules need a LIVE branch link with write access: a chain that only
 *  VIEWS the outlet (access 'view') gets no say over its staff's pay, and nor
 *  does one the outlet's stale `groupId` still names after the link was removed. */
export async function rulesFor(restaurantId, groupId) {
  const or = [{ restaurantId }];
  if (groupId) {
    const g = await RestaurantGroup.findOne({ _id: groupId, 'branches.restaurantId': restaurantId }, 'branches.$').lean();
    const link = g?.branches?.[0];
    if (link && link.access !== 'view') {
      or.push({ groupId, $or: [{ restaurantIds: { $size: 0 } }, { restaurantIds: restaurantId }] });
    }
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

  // Repair pass: a case that went `applied` (auto create, or a decideCase CAS)
  // but crashed before its money was written. Its evidence is already used, so
  // the firing never recurs and a second decide is a 409 — this is the only
  // place it gets finished. Outlet-wide, not per active rule, so a rule
  // switched off since still gets its applied cases paid.
  for (const c of await OpsCase.find({ restaurantId: rid, status: 'applied', adjustmentId: null })) {
    await ensureAdjustment(c);
  }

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

    let firings = evaluateRule({ rule, outcomes, usedOutcomeIds, pendingStaffIds, asOfYmd, fromYmd });
    if (!firings.length) continue;
    firings.sort((a, b) => (a.windowEnd < b.windowEnd ? -1 : a.windowEnd > b.windowEnd ? 1
      : a.firingKey < b.firingKey ? -1 : a.firingKey > b.firingKey ? 1 : 0));
    if (rule.mode !== 'auto') {
      // Escalate: one new case per person per run — the earliest. The rest are
      // not lost: their outcomes stay unused, so once this case is decided (and
      // stops blocking the person) they fire on a later night.
      const seen = new Set();
      firings = firings.filter((f) => {
        const k = String(f.staffId);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }

    // The person's CURRENT role, not their role on the evidence days: someone
    // promoted to manager since is decided by the owner/chain from now on.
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
        continue; // already created by an earlier run; the repair pass above finishes its money

      }

      if (auto) {
        await applyCase(c._id);
      } else {
        // A failed bell must not stop judging; the case is already on the Decisions list.
        await createNotification(getIO(), {
          restaurantId: rid,
          // A case about a manager must not ping that manager: owner only.
          type: c.cooOnly ? 'ops_case_pending_owner' : 'ops_case_pending',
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
