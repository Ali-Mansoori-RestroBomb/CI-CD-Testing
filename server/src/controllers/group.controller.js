import mongoose from 'mongoose';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import { signToken } from '../services/auth.service.js';
import { createLoginSession } from '../services/sessionCreate.js';
import { setAuthCookie, AUTH_COOKIE } from '../services/cookieAuth.js';
import { computeTodaySummary } from '../utils/todaySummary.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { resolveBranchWindow } from '../utils/branchWindow.js';
import { forEachBranch } from '../services/groupFanout.js';
import { computeExpenseSummary } from '../utils/expenseSummary.js';
import Offer from '../models/Offer.js';
import MenuItem from '../models/MenuItem.js';
import { createOfferForRestaurant } from '../services/offer.service.js';
import { resolveItemNames, resolveOfferForBranch } from '../services/chainOfferResolver.service.js';
import { runSalesReport } from '../services/salesReport.service.js';
import { SALES_TYPES, mergeSalesByType } from '../utils/salesMerge.js';
import { computeOfferReport } from '../utils/offerReport.js';
import { computeDiscountReport } from '../utils/discountReport.js';
import { computePaymentMixReport } from '../utils/paymentReport.js';
import { groupReportToCsv, groupReportToPdf } from '../services/groupReportExport.js';
import { buildPnlData, buildGstData, buildCashData } from './groupFinance.controller.js';
import GroupMember from '../models/GroupMember.js';
import { buildGroupMemberToken } from './auth.controller.js';
import { record } from '../services/chainAudit.service.js';
import { isChainOwner } from '../middleware/groupPermissions.middleware.js';

async function loadGroup(req) {
  const groupId = req.user?.groupId;
  if (!groupId) return null;
  return RestaurantGroup.findById(groupId);
}

export async function getGroupMe(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = group.branches.map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } })
      .select('name city isActive logo').lean();
    const byId = Object.fromEntries(restos.map((r) => [String(r._id), r]));
    const branches = group.branches.map((b) => {
      const r = byId[String(b.restaurantId)] || {};
      return {
        restaurantId: String(b.restaurantId),
        name: r.name || 'Unknown branch',
        city: r.city || null,
        logo: r.logo || null,
        access: b.access,
        isActive: r.isActive !== false,
      };
    });
    const tier = isChainOwner(req.user) ? 'owner' : 'member';
    const row = await GroupMember.findOne({ _id: req.user.groupMemberId || req.user.id, groupId: group._id })
      .select('name title permissions branches').lean().catch(() => null);
    // `member` keeps its old contract — the executive's grant, null for an owner.
    const member = tier === 'member' && row
      ? { title: row.title, permissions: row.permissions || [], branches: (row.branches || []).map((b) => String(b.restaurantId)) }
      : null;

    res.json({
      group: { id: String(group._id), name: group.name, logo: group.logo || null },
      branches,
      tier,
      me: row ? { name: row.name || null, title: row.title || null } : null,
      member,
    });
  } catch (err) { next(err); }
}

/**
 * The narrower of the two grants.
 *
 * A branch can be view-only for the whole chain, and a member can be view-only
 * on a branch that is otherwise writable. Either one wins. Anything absent is
 * treated as 'view' so a missing grant fails safe rather than wide.
 */
export function effectiveAccess(linkAccess, scopeAccess) {
  return linkAccess === 'full' && scopeAccess === 'full' ? 'full' : 'view';
}

/**
 * The branch token for a chain member.
 *
 * Deliberately shape-identical to a staff token: once minted, every existing
 * branch gate and the whole #28 module layer enforce this member with no
 * branch-side code at all. `groupMemberId` is what lets resumeGroup return
 * them as themselves rather than as the chain owner.
 */
export function buildBranchToken(member, scope, link, groupId) {
  return {
    id: String(member._id),
    role: scope.role,
    restaurantId: String(scope.restaurantId),
    actingAs: 'group',
    groupId: String(groupId),
    groupMemberId: String(member._id),
    chainTier: 'member',
    access: effectiveAccess(link.access, scope.access),
    modulePerms: scope.permissions || [],
    // Carried into the branch so the CHAIN gate keeps enforcing while the
    // member is inside one. Without it, entering a branch swapped `role` away
    // from 'group_member' and enforceGroupPermissions stopped recognising
    // them — an R&D exec whose preset excludes finance could then approve
    // expenses on /group/finance/approvals. Branch access is governed by
    // `modulePerms`; these govern /group/* and are a different list.
    groupPerms: member.permissions || [],
    email: member.email,
  };
}

/**
 * The branch token for a chain OWNER (spec 2026-10-04 §4.2). Names the person
 * (id + groupMemberId) so audit and session revocation are per-owner, and says
 * chainTier 'owner' so requireChainOwner still passes inside the branch.
 */
export function buildOwnerBranchToken(owner, link, groupId, rid) {
  return {
    id: String(owner._id),
    role: 'owner',
    restaurantId: String(rid),
    actingAs: 'group',
    groupId: String(groupId),
    groupMemberId: String(owner._id),
    chainTier: 'owner',
    access: link.access,
    email: owner.email,
  };
}

export async function enterBranch(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const rid = String(req.params.rid);
    const link = group.branches.find((b) => String(b.restaurantId) === rid);
    if (!link) return res.status(403).json({ error: 'Not a branch of your group.' });
    const resto = await Restaurant.findById(rid).select('name isActive').lean();
    if (!resto || resto.isActive === false) return res.status(404).json({ error: 'Branch not found' });

    // A chain MEMBER enters as themselves. The owner keeps the existing
    // behaviour — full owner access to any branch in the group.
    if (!isChainOwner(req.user)) {
      // groupId is in the filter deliberately. It is currently unwritable, so
      // _id alone would be safe today — but that makes the tenant boundary an
      // accident of another file rather than something this query states.
      const member = await GroupMember.findOne({
        _id: req.user.groupMemberId || req.user.id,
        groupId: group._id,
        isActive: true,
      });
      if (!member) return res.status(403).json({ error: 'Your chain account is not active.' });
      const scope = (member.branches || []).find((b) => String(b.restaurantId) === rid);
      if (!scope) return res.status(403).json({ error: 'You do not have access to this branch.' });

      const token = signToken(buildBranchToken(member, scope, link, group._id));
      await createLoginSession(token, member._id, 'Restaurant', rid, req);
      setAuthCookie(res, AUTH_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
      // role + modulePerms are returned so the CLIENT can draw the branch as it
      // actually is. Every caller used to hard-code role:'owner', which gave a
      // CFO the full owner sidebar and a 403 on nearly every link in it.
      return res.json({
        token,
        restaurantId: rid,
        access: effectiveAccess(link.access, scope.access),
        branchName: resto.name,
        role: scope.role,
        modulePerms: scope.permissions || [],
      });
    }

    const owner = await GroupMember.findOne({
      _id: req.user.groupMemberId || req.user.id, groupId: group._id, isOwner: true, isActive: true,
    });
    if (!owner) return res.status(403).json({ error: 'Your chain account is not active.' });
    const token = signToken(buildOwnerBranchToken(owner, link, group._id, rid));
    await createLoginSession(token, owner._id, 'Restaurant', rid, req);
    setAuthCookie(res, AUTH_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
    // The owner genuinely does enter as an unrestricted owner; saying so
    // explicitly means the client never has to assume it.
    res.json({ token, restaurantId: rid, access: link.access, branchName: resto.name, role: 'owner', modulePerms: [] });
  } catch (err) { next(err); }
}

export async function resumeGroup(req, res, next) {
  try {
    if (!(req.user?.groupId && req.user?.actingAs === 'group')) {
      return res.status(403).json({ error: 'Not in a group branch session.' });
    }
    // Every branch token minted since 2026-10-04 names its person. One that
    // does not is a pre-deploy owner token: send them through login rather than
    // guess who they are.
    if (!req.user.groupMemberId) {
      return res.status(403).json({ error: 'Sign in again to return to your chain console.' });
    }
    const group = await RestaurantGroup.findById(req.user.groupId).select('isActive').lean();
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (group.isActive === false) return res.status(403).json({ error: 'Account deactivated.' });
    const row = await GroupMember.findOne({ _id: req.user.groupMemberId, groupId: req.user.groupId, isActive: true });
    if (!row) return res.status(403).json({ error: 'Your chain account is not active.' });
    // Come back as the SAME tier you left as — never upgraded on the way.
    if ((row.isOwner === true) !== isChainOwner(req.user)) {
      return res.status(403).json({ error: 'Your chain account is not active.' });
    }
    const claims = buildGroupMemberToken(row);
    const token = signToken(claims);
    await createLoginSession(token, row._id, 'RestaurantGroup', null, req);
    setAuthCookie(res, AUTH_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
    res.json({
      user: {
        id: String(row._id), role: claims.role, groupId: String(row.groupId),
        email: row.email, name: row.name, title: row.title,
      },
    });
  } catch (err) { next(err); }
}

export async function getGroupSummary(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = group.branches.map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } })
      .select('name city isActive settings.timezone').lean();
    const byId = Object.fromEntries(restos.map((r) => [String(r._id), r]));
    const dateStr = (req.query.date && String(req.query.date).trim()) || null;

    const rows = await Promise.all(group.branches.map(async (link) => {
      const r = byId[String(link.restaurantId)];
      const base = { restaurantId: String(link.restaurantId), name: r?.name || 'Unknown', city: r?.city || null, access: link.access };
      if (!r) return { ...base, sales: 0, orders: 0, trendPct: null, live: false, _top: [], _pl: { received: 0, preparing: 0, ready: 0 } };
      try {
        const tz = r.settings?.timezone || 'Asia/Kolkata';
        const ymd = dateStr || new Date().toLocaleDateString('en-CA', { timeZone: tz });
        const { start, end } = dateRangeInTZ(ymd, tz);
        const prevYmd = new Date(new Date(`${ymd}T00:00:00`).getTime() - 86400e3).toLocaleDateString('en-CA');
        const prev = dateRangeInTZ(prevYmd, tz);
        const [today, yest] = await Promise.all([
          computeTodaySummary(r._id, { start, end }),
          computeTodaySummary(r._id, { start: prev.start, end: prev.end }),
        ]);
        const ySales = yest.totals.revenue || 0;
        const trendPct = ySales > 0 ? Math.round(((today.totals.revenue - ySales) / ySales) * 100) : null;
        return { ...base, sales: today.totals.revenue, orders: today.totals.orders, trendPct, live: true, _top: today.topItems, _pl: today.pipeline };
      } catch {
        return { ...base, sales: 0, orders: 0, trendPct: null, live: false, _top: [], _pl: { received: 0, preparing: 0, ready: 0 } };
      }
    }));

    const sales = rows.reduce((s, b) => s + (b.sales || 0), 0);
    const orders = rows.reduce((s, b) => s + (b.orders || 0), 0);
    const pipeline = rows.reduce((acc, b) => {
      acc.received += b._pl?.received || 0;
      acc.preparing += b._pl?.preparing || 0;
      acc.ready += b._pl?.ready || 0;
      return acc;
    }, { received: 0, preparing: 0, ready: 0 });
    const topMap = new Map();
    for (const b of rows) for (const it of b._top || []) {
      const cur = topMap.get(it.name) || { name: it.name, qty: 0, sales: 0 };
      cur.qty += it.qty || 0; cur.sales += it.revenue || 0; topMap.set(it.name, cur);
    }
    const topItems = [...topMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 5);
    const branches = rows.map(({ _top, _pl, ...b }) => b);

    res.json({
      date: dateStr || new Date().toLocaleDateString('en-CA'),
      totals: { sales, orders, avgOrderValue: orders ? Math.round((sales / orders) * 100) / 100 : 0, branchCount: rows.length },
      pipeline,
      branches, topItems,
    });
  } catch (err) { next(err); }
}

export async function buildLeaderboardReport(group, { metric: rawMetric, from, to } = {}) {
  const metric = ['sales', 'orders', 'aov', 'growth'].includes(rawMetric) ? rawMetric : 'sales';
  from = from ? String(from).trim() : null;
  to = to ? String(to).trim() : null;
  const rows = await forEachBranch(group, async (r) => {
    const { start, end } = resolveBranchWindow(r, from, to);
    const cur = await computeTodaySummary(r._id, { start, end });
    let growthPct = null;
    if (metric === 'growth') {
      const span = end - start;
      const prev = await computeTodaySummary(r._id, { start: new Date(start.getTime() - span), end: new Date(start.getTime()) });
      const p = prev.totals.revenue || 0;
      growthPct = p > 0 ? Math.round(((cur.totals.revenue - p) / p) * 10000) / 100 : null;
    }
    return { sales: cur.totals.revenue, orders: cur.totals.orders, aov: cur.totals.aov, growthPct };
  });
  const branches = rows.map((row) => ({ restaurantId: row.restaurantId, name: row.name, access: row.access, live: !row.error && !!row.value, sales: row.value?.sales || 0, orders: row.value?.orders || 0, aov: row.value?.aov || 0, growthPct: row.value?.growthPct ?? null }));
  const key = metric === 'growth' ? 'growthPct' : metric;
  branches.sort((a, b) => ((b[key] ?? -Infinity) - (a[key] ?? -Infinity)) || (b.sales - a.sales));
  return { range: { from, to }, metric, branches, best: branches[0]?.restaurantId || null, worst: branches[branches.length - 1]?.restaurantId || null };
}

export async function getGroupLeaderboard(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const result = await buildLeaderboardReport(group, { metric: req.query.metric, from: req.query.from, to: req.query.to });
    res.json(result);
  } catch (err) { next(err); }
}

export async function getGroupSalesReport(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const from = req.query.from ? String(req.query.from).trim() : null;
    const to = req.query.to ? String(req.query.to).trim() : null;

    const rows = await forEachBranch(group, async (r) => {
      const { start, end } = resolveBranchWindow(r, from, to);
      return computeTodaySummary(r._id, { start, end });
    });

    const emptyPay = () => ({ cash: { orders: 0, revenue: 0 }, upi: { orders: 0, revenue: 0 }, card: { orders: 0, revenue: 0 }, online: { orders: 0, revenue: 0 }, unpaid: { orders: 0, revenue: 0 } });
    const emptyCh = () => ({ dine_in: { orders: 0, revenue: 0 }, delivery: { orders: 0, revenue: 0 }, counter: { orders: 0, revenue: 0 }, room: { orders: 0, revenue: 0 } });
    const byPayment = emptyPay();
    const byChannel = emptyCh();
    const topMap = new Map();
    let sales = 0, orders = 0;
    const branches = rows.map((row) => {
      const s = row.value;
      const live = !row.error && !!s;
      const bSales = s?.totals?.revenue || 0;
      const bOrders = s?.totals?.orders || 0;
      sales += bSales; orders += bOrders;
      if (s) {
        for (const k of Object.keys(byPayment)) { byPayment[k].orders += s.byPayment[k]?.orders || 0; byPayment[k].revenue += s.byPayment[k]?.revenue || 0; }
        for (const k of Object.keys(byChannel)) { byChannel[k].orders += s.byChannel[k]?.orders || 0; byChannel[k].revenue += s.byChannel[k]?.revenue || 0; }
        for (const it of s.topItems || []) { const cur = topMap.get(it.name) || { name: it.name, qty: 0, sales: 0 }; cur.qty += it.qty || 0; cur.sales += it.revenue || 0; topMap.set(it.name, cur); }
      }
      return { restaurantId: row.restaurantId, name: row.name, city: row.city ?? null, access: row.access, sales: bSales, orders: bOrders, avgOrderValue: bOrders ? Math.round((bSales / bOrders) * 100) / 100 : 0, live };
    });
    const topItems = [...topMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 10);

    res.json({
      range: { from, to },
      totals: { sales, orders, avgOrderValue: orders ? Math.round((sales / orders) * 100) / 100 : 0, branchCount: rows.length },
      byPayment, byChannel, branches, topItems,
    });
  } catch (err) { next(err); }
}

export async function buildSalesReport(group, { type = 'summary', from, to } = {}) {
  from = from ? String(from).trim() : null;
  to = to ? String(to).trim() : null;
  const rows = await forEachBranch(group, async (r) => {
    const tz = r.settings?.timezone || 'Asia/Kolkata';
    const { start, end } = resolveBranchWindow(r, from, to);
    return runSalesReport(type, r._id, start, end, tz);
  });
  const combined = mergeSalesByType(type, rows.map((row) => row.value));
  const branches = rows.map((row) => ({ restaurantId: row.restaurantId, name: row.name, city: row.city ?? null, access: row.access, live: !row.error && !!row.value, data: row.value || null }));
  return { type, range: { from, to }, combined, branches };
}

export async function getGroupSalesReportByType(req, res, next) {
  try {
    const type = req.params.type || 'summary';
    if (!SALES_TYPES.includes(type)) return res.status(400).json({ error: `Unknown sales report type: ${type}` });
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const result = await buildSalesReport(group, { type, from: req.query.from, to: req.query.to });
    res.json(result);
  } catch (err) { next(err); }
}

export async function getGroupExpenseReport(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const from = req.query.from ? String(req.query.from).trim() : null;
    const to = req.query.to ? String(req.query.to).trim() : null;
    const rows = await forEachBranch(group, async (r) => {
      const { start, end } = resolveBranchWindow(r, from, to);
      return computeExpenseSummary(r._id, { start, end });
    });
    const byPaymentMode = { cash: 0, upi: 0, card: 0, bank: 0, credit: 0 };
    let expense = 0, withdrawal = 0, deposit = 0;
    const branches = rows.map((row) => {
      const s = row.value; const live = !row.error && !!s;
      const e = s?.expense || 0, w = s?.withdrawal || 0, d = s?.deposit || 0;
      expense += e; withdrawal += w; deposit += d;
      if (s) for (const k of Object.keys(byPaymentMode)) byPaymentMode[k] += s.byPaymentMode[k] || 0;
      return { restaurantId: row.restaurantId, name: row.name, access: row.access, expense: e, withdrawal: w, deposit: d, net: e + w - d, live };
    });
    res.json({ range: { from, to }, totals: { expense, withdrawal, deposit, net: expense + withdrawal - deposit, branchCount: rows.length }, byPaymentMode, branches });
  } catch (err) { next(err); }
}

export async function buildDiscountsReport(group, { from, to } = {}) {
  from = from ? String(from).trim() : null;
  to = to ? String(to).trim() : null;
  const rows = await forEachBranch(group, async (r) => {
    const { start, end } = resolveBranchWindow(r, from, to);
    return computeDiscountReport(r._id, { start, end });
  });
  let discountTotal = 0, discountedOrders = 0, cancelledCount = 0, cancelledAmount = 0, refundedCount = 0, refundedAmount = 0;
  const branches = rows.map((row) => {
    const s = row.value; const live = !row.error && !!s;
    const d = s || { discountTotal: 0, discountedOrders: 0, cancelledCount: 0, cancelledAmount: 0, refundedCount: 0, refundedAmount: 0 };
    discountTotal += d.discountTotal;
    discountedOrders += d.discountedOrders;
    cancelledCount += d.cancelledCount;
    cancelledAmount += d.cancelledAmount;
    refundedCount += d.refundedCount;
    refundedAmount += d.refundedAmount;
    return { restaurantId: row.restaurantId, name: row.name, access: row.access, live, ...d };
  });
  return {
    range: { from, to },
    totals: {
      discountTotal: Math.round(discountTotal * 100) / 100,
      discountedOrders,
      cancelledCount,
      cancelledAmount: Math.round(cancelledAmount * 100) / 100,
      refundedCount,
      refundedAmount: Math.round(refundedAmount * 100) / 100,
      branchCount: rows.length,
    },
    branches,
  };
}

export async function getGroupDiscountsReport(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const result = await buildDiscountsReport(group, { from: req.query.from, to: req.query.to });
    res.json(result);
  } catch (err) { next(err); }
}

export async function buildOffersReport(group, { from, to } = {}) {
  from = from ? String(from).trim() : null;
  to = to ? String(to).trim() : null;
  const rows = await forEachBranch(group, async (r) => {
    const { start, end } = resolveBranchWindow(r, from, to);
    return computeOfferReport(r._id, { start, end });
  });
  const map = new Map();
  for (const row of rows) for (const off of row.value || []) {
    const key = off.code || off.label;
    const cur = map.get(key) || { key, label: off.label, type: off.type, redemptions: 0, discountGiven: 0, revenueOnOffer: 0 };
    cur.redemptions += off.redemptions;
    cur.discountGiven += off.discountGiven;
    cur.revenueOnOffer += off.revenueOnOffer;
    map.set(key, cur);
  }
  const combined = [...map.values()]
    .map((c) => ({ ...c, discountGiven: Math.round(c.discountGiven * 100) / 100, revenueOnOffer: Math.round(c.revenueOnOffer * 100) / 100 }))
    .sort((a, b) => b.redemptions - a.redemptions);
  const branches = rows.map((row) => ({ restaurantId: row.restaurantId, name: row.name, access: row.access, live: !row.error, offers: row.value || [] }));
  return { range: { from, to }, combined, branches };
}

export async function getGroupOffersReport(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const result = await buildOffersReport(group, { from: req.query.from, to: req.query.to });
    res.json(result);
  } catch (err) { next(err); }
}

export async function getGroupOffers(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const rows = await forEachBranch(group, async (r) => {
      const offers = await Offer.find({ restaurantId: r._id }).sort({ startAt: -1 }).lean();
      return offers.map((o) => ({
        id: String(o._id), label: o.label, type: o.type, value: o.value,
        code: o.code || null, isActive: o.isActive, startAt: o.startAt, endAt: o.endAt,
        // Without these the list renders "combo · undefined" — a combo has no
        // `value` the owner set, only a saving derived from branch prices.
        comboItems: o.comboItems || null,
        comboPrice: o.comboPrice ?? null,
        priceOverrides: o.priceOverrides || null,
        itemIds: o.itemIds || null,
        dailyWindow: o.dailyWindow || null,
        days: o.days || null,
      }));
    });
    res.json({ branches: rows.map((row) => ({ restaurantId: row.restaurantId, name: row.name, access: row.access, offers: row.value || [] })) });
  } catch (err) { next(err); }
}

export async function createGroupOffers(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    // `spec` carries dish NAMES, never ids — see chainOfferResolver.service.js.
    // This used to refuse combo/price_override/itemIds outright, because
    // MenuItem ids are scoped to a restaurant and copying one across branches
    // would attach the offer to a different dish. Resolving per branch removes
    // the reason for the refusal rather than relaxing it.
    const { restaurantIds, ...spec } = req.body || {};
    const requested = new Set((restaurantIds || []).map(String));
    const created = [], skipped = [], failed = [];
    const memberById = new Map(group.branches.map((b) => [String(b.restaurantId), b]));
    for (const rid of requested) {
      const link = memberById.get(rid);
      if (!link) { skipped.push({ restaurantId: rid, reason: 'not-a-member' }); continue; }
      if (link.access === 'view') { skipped.push({ restaurantId: rid, reason: 'view-only' }); continue; }

      // This branch's own menu. Names in, this branch's ids out.
      const items = await MenuItem.find({ restaurantId: rid }).select('_id name price').lean();
      const { body, skip, matchedCount, missing } = resolveOfferForBranch(spec, items);
      if (skip) { skipped.push({ restaurantId: rid, reason: skip.reason, missing: skip.missing }); continue; }

      try {
        const offer = await createOfferForRestaurant(rid, body, req.user);
        created.push({ restaurantId: rid, offerId: String(offer._id), matched: matchedCount, missing });
      } catch (e) {
        // A combo priced above THIS branch's own item sum lands here, which is
        // correct and worth reading: branch prices differ, so one chain combo
        // price is not automatically valid everywhere.
        failed.push({ restaurantId: rid, error: e.message });
      }
    }

    if (created.length) {
      // Offer has no top-level `title` — its human name is `label`
      // (Offer.js:8, required by offer.service.js), with an optional `code`.
      // `offerBody.name` does not exist on this schema; using it would always
      // fall through to the generic fallback and lose the real name.
      const offerLabel = spec?.label || spec?.code || 'Chain offer';
      await record(req, {
        groupId: group._id,
        action: 'offer.published',
        target: { type: 'offer', id: null, label: offerLabel },
      });
    }

    res.status(created.length ? 201 : 200).json({ created, skipped, failed });
  } catch (err) { next(err); }
}

/**
 * One branch's menu, so the chain form has dishes to pick from.
 *
 * The chain console had no way to read a branch menu before this. Names picked
 * here are what travel to createGroupOffers — the ids are never sent back up,
 * because they only mean anything inside this one branch.
 */
export async function getGroupOfferItems(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const rid = String(req.query.rid || '');
    if (!rid) return res.status(400).json({ error: 'rid is required.' });

    // Membership checked before the query, not after: another chain's branch
    // must miss, not match-then-fail. Same check actGroupApproval makes.
    const link = group.branches.find((b) => String(b.restaurantId) === rid);
    if (!link) return res.status(403).json({ error: 'Not a branch of your group.' });

    const items = await MenuItem.find({ restaurantId: rid })
      .select('_id name price category')
      .sort({ name: 1 })
      .lean();

    res.json({
      restaurantId: rid,
      items: items.map((i) => ({ id: String(i._id), name: i.name, price: i.price, category: i.category || null })),
    });
  } catch (err) { next(err); }
}

/**
 * What each branch would match, before anything is published.
 *
 * `itemsSubtotal` is the sum of that branch's OWN prices for the matched
 * dishes. createOfferForRestaurant requires comboPrice to be strictly below
 * that sum, and branch prices differ — so a ₹99 combo can be valid in one
 * branch and refused in another. Surfacing the number here turns that from a
 * failed row after publishing into a decision before it.
 */
export async function previewGroupOfferMatch(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const names = Array.isArray(req.body?.names) ? req.body.names.filter((n) => String(n || '').trim()) : [];
    const restaurantIds = Array.isArray(req.body?.restaurantIds) ? req.body.restaurantIds.map(String) : [];
    if (!names.length) return res.status(400).json({ error: 'Pick at least one dish.' });
    if (!restaurantIds.length) return res.status(400).json({ error: 'Select at least one branch.' });

    const memberById = new Map(group.branches.map((b) => [String(b.restaurantId), b]));
    for (const rid of restaurantIds) {
      if (!memberById.has(rid)) return res.status(403).json({ error: 'Not a branch of your group.' });
    }

    const restos = await Restaurant.find({ _id: { $in: restaurantIds } }).select('name').lean();
    const nameById = new Map(restos.map((r) => [String(r._id), r.name]));

    const branches = [];
    for (const rid of restaurantIds) {
      const items = await MenuItem.find({ restaurantId: rid }).select('_id name price').lean();
      const r = resolveItemNames(names, items);
      branches.push({
        restaurantId: rid,
        name: nameById.get(rid) || 'Unknown branch',
        access: memberById.get(rid).access,
        matched: r.matched.map((m) => ({ name: m.name, price: m.price })),
        missing: r.missing,
        ambiguous: r.ambiguous,
        itemsSubtotal: r.matched.reduce((s, m) => s + (Number(m.price) || 0), 0),
      });
    }

    res.json({ branches });
  } catch (err) { next(err); }
}

export async function buildPaymentsReport(group, { from, to } = {}) {
  from = from ? String(from).trim() : null;
  to = to ? String(to).trim() : null;
  const rows = await forEachBranch(group, async (r) => {
    const { start, end } = resolveBranchWindow(r, from, to);
    return computePaymentMixReport(r._id, { start, end });
  });

  const emptyByMethod = () => ({ cash: { orders: 0, revenue: 0 }, upi: { orders: 0, revenue: 0 }, card: { orders: 0, revenue: 0 }, online: { orders: 0, revenue: 0 }, unpaid: { orders: 0, revenue: 0 } });
  const emptyBySource = () => ({ direct: 0, swiggy: 0, zomato: 0, other: 0 });
  const byMethod = emptyByMethod();
  const bySource = emptyBySource();
  let unsettledCount = 0, unsettledAmount = 0, total = 0;

  const branches = rows.map((row) => {
    const s = row.value;
    const live = !row.error && !!s;
    if (s) {
      for (const k of Object.keys(byMethod)) { byMethod[k].orders += s.byMethod[k]?.orders || 0; byMethod[k].revenue += s.byMethod[k]?.revenue || 0; }
      for (const k of Object.keys(bySource)) bySource[k] += s.bySource[k] || 0;
      unsettledCount += s.unsettledCount || 0;
      unsettledAmount += s.unsettledAmount || 0;
      total += s.total || 0;
    }
    return { restaurantId: row.restaurantId, name: row.name, access: row.access, live, ...(s || {}) };
  });

  const r2 = (n) => Math.round((n || 0) * 100) / 100;
  for (const k of Object.keys(byMethod)) byMethod[k].revenue = r2(byMethod[k].revenue);
  for (const k of Object.keys(bySource)) bySource[k] = r2(bySource[k]);
  total = r2(total);
  unsettledAmount = r2(unsettledAmount);
  const aggregatorSharePct = total > 0 ? r2(((bySource.swiggy + bySource.zomato) / total) * 100) : 0;

  return {
    range: { from, to },
    combined: { byMethod, bySource, aggregatorSharePct, unsettledCount, unsettledAmount, total },
    branches,
  };
}

export async function getGroupPaymentsReport(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const result = await buildPaymentsReport(group, { from: req.query.from, to: req.query.to });
    res.json(result);
  } catch (err) { next(err); }
}

export async function toggleGroupOffers(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const { pairs, isActive } = req.body || {};
    const memberById = new Map(group.branches.map((b) => [String(b.restaurantId), b]));
    const updated = [], skipped = [];
    for (const p of pairs || []) {
      const link = memberById.get(String(p.restaurantId));
      if (!link || link.access === 'view') { skipped.push({ ...p, reason: link ? 'view-only' : 'not-a-member' }); continue; }
      if (!mongoose.isValidObjectId(p.offerId)) { skipped.push({ ...p, reason: 'not-found' }); continue; }
      try {
        const r = await Offer.updateOne({ _id: p.offerId, restaurantId: p.restaurantId }, { $set: { isActive: !!isActive } });
        if (r.matchedCount) updated.push(p); else skipped.push({ ...p, reason: 'not-found' });
      } catch {
        skipped.push({ ...p, reason: 'error' });
      }
    }

    if (updated.length) {
      // No offer body here (just offerId/restaurantId pairs) — nothing to
      // read a name off, so the label describes what happened instead of
      // guessing at a per-offer name.
      const offerLabel = `${updated.length} offer${updated.length === 1 ? '' : 's'} ${isActive ? 'activated' : 'deactivated'}`;
      await record(req, {
        groupId: group._id,
        // Not 'published' — a toggle is not a publish, and reusing the action
        // made the timeline read `Published "2 offers deactivated"`.
        action: 'offer.updated',
        target: { type: 'offer', id: null, label: offerLabel },
      });
    }

    res.json({ updated, skipped });
  } catch (err) { next(err); }
}

const REPORT_BUILDERS = {
  sales: (group, opts) => buildSalesReport(group, opts),
  offers: (group, opts) => buildOffersReport(group, opts),
  leaderboard: (group, opts) => buildLeaderboardReport(group, opts),
  discounts: (group, opts) => buildDiscountsReport(group, opts),
  payments: (group, opts) => buildPaymentsReport(group, opts),
  pnl: (group, opts) => buildPnlData(group, opts),
  gst: (group, opts) => buildGstData(group, opts),
  cash: (group, opts) => buildCashData(group, opts),
};

export async function exportGroupReport(req, res, next) {
  try {
    const report = req.params.report;
    const builder = REPORT_BUILDERS[report];
    if (!builder) return res.status(400).json({ error: `Unknown report: ${report}` });
    const format = req.query.format === 'pdf' ? 'pdf' : 'csv';
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const from = req.query.from || 'today';
    const to = req.query.to || from;

    const data = await builder(group, {
      from: req.query.from,
      to: req.query.to,
      type: req.query.type || 'summary',
      metric: req.query.metric,
    });

    if (format === 'pdf') {
      const buf = await groupReportToPdf(report, data, group.name);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="chain_${report}_${from}_${to}.pdf"`);
      return res.send(buf);
    }

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="chain_${report}_${from}_${to}.csv"`);
    res.send(groupReportToCsv(report, data));
  } catch (err) { next(err); }
}
