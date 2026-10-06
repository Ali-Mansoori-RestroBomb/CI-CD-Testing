import mongoose from 'mongoose';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import Supplier from '../models/Supplier.js';
import ChainSupplier from '../models/ChainSupplier.js';
import SupplierPayment from '../models/SupplierPayment.js';
import { record, resolveActor } from '../services/chainAudit.service.js';
import {
  ServiceError, supplierDues, supplierStatement, previewPayment, createPayment, voidPayment, resolveChainScope,
  previewAdvance, applyAdvance,
} from '../services/supplierCredit/supplierCredit.service.js';
import { purchaseLedger } from '../services/supplierCredit/purchaseLedger.service.js';
import { dateRangeInTZ } from '../utils/dateRange.js';

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const fail = (res, next, err) => (err instanceof ServiceError ? res.status(err.status).json({ error: err.message }) : next(err));

/**
 * Head-office supplier-credit console. Scoped to the branches that have
 * `flags.supplierCredit` on AND are in `group.branches` — a branch missing
 * either is invisible here, same as the outlet-level feature would be for it.
 */
async function loadContext(req) {
  const group = req.user?.groupId ? await RestaurantGroup.findById(req.user.groupId).lean() : null;
  if (!group) throw new ServiceError(404, 'Group not found');
  const ids = group.branches.map((b) => b.restaurantId);
  const branches = await Restaurant.find({ _id: { $in: ids }, 'flags.supplierCredit': true }).select('name settings.timezone').lean();
  const fullAccess = new Set(group.branches.filter((b) => b.access !== 'view').map((b) => String(b.restaurantId)));
  return { group, branches, branchIds: branches.map((b) => String(b._id)), nameOf: new Map(branches.map((b) => [String(b._id), b.name])), fullAccess };
}

/**
 * Validate + normalise `links` against the caller's chain, never against the whole DB.
 * `keep` = links this chain supplier already has: keeping one (i.e. unlinking its
 * siblings) is not a new link, so it is not re-checked against today's flag — a
 * branch switched off after linking must not make the rest impossible to unlink.
 */
async function cleanLinks(ctx, links, keep = []) {
  if (!Array.isArray(links) || !links.length) throw new ServiceError(400, 'Pick at least one outlet supplier');
  const kept = new Set(keep.map((l) => `${l.restaurantId}|${l.supplierId}`));
  const groupBranches = new Set(ctx.group.branches.map((b) => String(b.restaurantId)));
  const out = [];
  for (const l of links) {
    if (!mongoose.Types.ObjectId.isValid(String(l.restaurantId)) || !mongoose.Types.ObjectId.isValid(String(l.supplierId))) throw new ServiceError(400, 'Invalid supplier link');
    const isKept = kept.has(`${l.restaurantId}|${l.supplierId}`) && groupBranches.has(String(l.restaurantId));
    if (!isKept && !ctx.branchIds.includes(String(l.restaurantId))) throw new ServiceError(400, 'That outlet is not in your chain or has supplier credit off');
    const ok = await Supplier.exists({ _id: l.supplierId, restaurantId: l.restaurantId });
    if (!ok) throw new ServiceError(400, 'That supplier does not belong to that outlet');
    out.push({ restaurantId: oid(l.restaurantId), supplierId: oid(l.supplierId) });
  }
  return out;
}

export async function listChainSuppliers(req, res, next) {
  try {
    const ctx = await loadContext(req);
    // `enabled` = some branch has flags.supplierCredit on (spec §9: the chain's
    // Suppliers/Purchases tabs show only then). `?enabledOnly=1` is the cheap probe
    // the finance page makes on mount — no dues aggregation.
    const enabled = ctx.branchIds.length > 0;
    if (req.query?.enabledOnly === '1' || req.query?.enabledOnly === 1) return res.json({ enabled });
    const [chain, dues, sups] = await Promise.all([
      ChainSupplier.find({ groupId: ctx.group._id, isActive: true }).lean(),
      supplierDues({ restaurantIds: ctx.branchIds }),
      Supplier.find({ restaurantId: { $in: ctx.branchIds.map(oid) } }).select('name restaurantId').lean(),
    ]);
    // Every payment still holding advance for these chain suppliers: head-office ones
    // (by chainSupplierId) and outlet ones on a linked, flag-on branch. Their ids are
    // what the console's "Use advance" applies, one by one.
    const inScope = new Set(ctx.branchIds);
    const linkPairs = chain.flatMap((c) => c.links.filter((l) => inScope.has(String(l.restaurantId))));
    const advPays = chain.length ? await SupplierPayment.find({
      'voided.isVoided': { $ne: true }, unallocated: { $gt: 0.004 },
      $or: [
        { groupId: ctx.group._id, chainSupplierId: { $in: chain.map((c) => c._id) } },
        ...(linkPairs.length ? [{ $or: linkPairs.map((l) => ({ restaurantId: l.restaurantId, supplierId: l.supplierId })) }] : []),
      ],
    }).sort({ paidAt: 1, _id: 1 }).select('chainSupplierId restaurantId supplierId unallocated').lean() : [];
    const supName = new Map(sups.map((s) => [String(s._id), s.name]));
    const dueBy = new Map(dues.map((d) => [`${d.restaurantId}|${d.supplierId}`, d]));
    const linked = new Set();
    const chainSuppliers = chain.map((c) => {
      const byBranch = [];
      let due = 0;
      const pairKeys = new Set();
      const links = c.links.map((l) => {
        const k = `${l.restaurantId}|${l.supplierId}`; linked.add(k); pairKeys.add(k);
        const d = dueBy.get(k);
        if (d) { due += d.due; byBranch.push({ restaurantId: String(l.restaurantId), due: d.due }); }
        return { restaurantId: String(l.restaurantId), supplierId: String(l.supplierId), branchName: ctx.nameOf.get(String(l.restaurantId)) || '', supplierName: supName.get(String(l.supplierId)) || '' };
      });
      const advancePayments = advPays
        .filter((p) => (p.chainSupplierId && String(p.chainSupplierId) === String(c._id))
          || (p.restaurantId && inScope.has(String(p.restaurantId)) && pairKeys.has(`${p.restaurantId}|${p.supplierId}`)))
        .map((p) => ({ id: String(p._id), unallocated: Math.round(p.unallocated * 100) / 100, headOffice: !p.restaurantId }));
      const advance = advancePayments.reduce((s, p) => s + Math.round(p.unallocated * 100), 0) / 100;
      return { id: String(c._id), name: c.name, isActive: c.isActive !== false, links, due: Math.round(due * 100) / 100, advance, advancePayments, byBranch };
    }).sort((a, b) => b.due - a.due);
    const unlinked = dues
      .filter((d) => d.due > 0 && !linked.has(`${d.restaurantId}|${d.supplierId}`))
      .map((d) => ({ restaurantId: d.restaurantId, branchName: ctx.nameOf.get(d.restaurantId) || '', supplierId: d.supplierId, name: d.supplierId ? (supName.get(d.supplierId) || 'Supplier') : 'No supplier', due: d.due }));
    res.json({ enabled, chainSuppliers, unlinked });
  } catch (err) { fail(res, next, err); }
}

/** Same normalised name at >= 2 branches, none of which are already linked. Never auto-links. */
export async function getSuggestions(req, res, next) {
  try {
    const ctx = await loadContext(req);
    const [sups, chain] = await Promise.all([
      Supplier.find({ restaurantId: { $in: ctx.branchIds.map(oid) }, isActive: { $ne: false } }).select('name restaurantId').lean(),
      ChainSupplier.find({ groupId: ctx.group._id }).select('links').lean(),
    ]);
    const taken = new Set(chain.flatMap((c) => c.links.map((l) => String(l.supplierId))));
    const groups = new Map();
    for (const s of sups) {
      if (taken.has(String(s._id))) continue;
      const k = norm(s.name); if (!k) continue;
      if (!groups.has(k)) groups.set(k, { name: s.name.trim(), links: [] });
      groups.get(k).links.push({ restaurantId: String(s.restaurantId), supplierId: String(s._id), branchName: ctx.nameOf.get(String(s.restaurantId)) || '' });
    }
    const suggestions = [...groups.values()].filter((g) => new Set(g.links.map((l) => l.restaurantId)).size >= 2);
    // Every unlinked outlet supplier, by branch — for linking by hand when the
    // names don't match ("Hyperpure" at one outlet, "HP Foods" at another).
    const available = ctx.branches.map((b) => ({
      restaurantId: String(b._id),
      branchName: b.name || '',
      suppliers: sups.filter((x) => String(x.restaurantId) === String(b._id) && !taken.has(String(x._id)))
        .map((x) => ({ supplierId: String(x._id), name: x.name }))
        .sort((a, z) => a.name.localeCompare(z.name)),
    })).filter((b) => b.suppliers.length);
    res.json({ suggestions, available });
  } catch (err) { fail(res, next, err); }
}

export async function createChainSupplier(req, res, next) {
  try {
    const ctx = await loadContext(req);
    const name = String(req.body?.name || '').trim();
    if (!name) throw new ServiceError(400, 'Name the supplier');
    const links = await cleanLinks(ctx, req.body?.links);
    try {
      const doc = await ChainSupplier.create({ groupId: ctx.group._id, name, links, createdBy: req.user?.id && mongoose.Types.ObjectId.isValid(req.user.id) ? oid(req.user.id) : null });
      await record(req, { groupId: req.user.groupId, action: 'finance.chain_supplier_created', target: { type: 'chain_supplier', id: doc._id, label: name } });
      res.status(201).json(doc);
    } catch (e) {
      if (e.code === 11000) throw new ServiceError(409, 'One of those suppliers is already linked to another chain supplier');
      throw e;
    }
  } catch (err) { fail(res, next, err); }
}

export async function updateChainSupplier(req, res, next) {
  try {
    const ctx = await loadContext(req);
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id))) throw new ServiceError(400, 'Invalid id');
    const current = await ChainSupplier.findOne({ _id: req.params.id, groupId: ctx.group._id }).lean();
    if (!current) throw new ServiceError(404, 'Supplier not found');
    const set = {};
    if (req.body?.name != null) { const n = String(req.body.name).trim(); if (!n) throw new ServiceError(400, 'Name the supplier'); set.name = n; }
    if (typeof req.body?.isActive === 'boolean') set.isActive = req.body.isActive;
    if (set.isActive === false) {
      // Deactivated: drop its links so the unique (group, links.supplierId) index
      // never blocks linking those outlet suppliers again. Past head-office
      // payments keep their allocations (spec §4.3).
      set.links = [];
    } else if (req.body?.links != null) {
      set.links = await cleanLinks(ctx, req.body.links, current.links.map((l) => ({ restaurantId: String(l.restaurantId), supplierId: String(l.supplierId) })));
    }
    try {
      const doc = await ChainSupplier.findOneAndUpdate({ _id: req.params.id, groupId: ctx.group._id }, { $set: set }, { new: true }).lean();
      if (!doc) throw new ServiceError(404, 'Supplier not found');
      await record(req, { groupId: req.user.groupId, action: 'finance.chain_supplier_updated', target: { type: 'chain_supplier', id: doc._id, label: doc.name } });
      res.json(doc);
    } catch (e) {
      if (e.code === 11000) throw new ServiceError(409, 'One of those suppliers is already linked to another chain supplier');
      throw e;
    }
  } catch (err) { fail(res, next, err); }
}

export async function getChainStatement(req, res, next) {
  try {
    const ctx = await loadContext(req);
    const s = await resolveChainScope({ groupId: ctx.group._id, chainSupplierId: req.params.id });
    const tz = ctx.branches[0]?.settings?.timezone || 'Asia/Kolkata';
    const from = req.query.from ? dateRangeInTZ(String(req.query.from), tz).start : null;
    const to = req.query.to ? dateRangeInTZ(String(req.query.to), tz).end : null;
    const st = await supplierStatement({ ...s, from, to, chainSupplierId: req.params.id });
    res.json({ ...st, rows: st.rows.map((r) => ({ ...r, branchName: r.restaurantId ? ctx.nameOf.get(r.restaurantId) || '' : 'Head office' })) });
  } catch (err) { fail(res, next, err); }
}

async function chainInput(req) {
  const actor = await resolveActor(req);
  return {
    scope: { groupId: String(req.user.groupId), chainSupplierId: String(req.body?.chainSupplierId || '') },
    amount: req.body?.amount, paidAt: req.body?.paidAt, mode: req.body?.mode, allocations: req.body?.allocations,
    note: req.body?.note, receiptUrl: req.body?.receiptUrl,
    recordedBy: { userId: req.user?.id && mongoose.Types.ObjectId.isValid(req.user.id) ? oid(req.user.id) : null, name: actor.title ? `${actor.name} (${actor.title})` : actor.name, role: 'chain', via: 'chain' },
  };
}

/**
 * A chain supplier's links are set at link time, against the branches that
 * had `flags.supplierCredit` on THEN. A branch can have the flag flipped off
 * afterwards without the link being edited, so a bill on that branch can
 * still show up in `previewPayment`'s allocations today even though
 * `loadContext` no longer counts that branch as in scope. Refusing here
 * (rather than silently paying it, or silently dropping the line) is the
 * same "fail closed" posture the rest of this console takes.
 */
function refuseFlagOffAllocations(ctx, preview) {
  if (preview.allocations.some((a) => !ctx.branchIds.includes(a.restaurantId))) {
    throw new ServiceError(400, 'One of those outlets has supplier credit switched off — unlink it or turn the flag back on before paying');
  }
}

export async function previewChainPayment(req, res, next) {
  try {
    const ctx = await loadContext(req);
    if (!mongoose.Types.ObjectId.isValid(String(req.body?.chainSupplierId))) throw new ServiceError(400, 'Pick the supplier');
    const preview = await previewPayment(await chainInput(req));
    refuseFlagOffAllocations(ctx, preview);
    res.json(preview);
  } catch (err) { fail(res, next, err); }
}

export async function createChainPayment(req, res, next) {
  try {
    const ctx = await loadContext(req);
    if (!mongoose.Types.ObjectId.isValid(String(req.body?.chainSupplierId))) throw new ServiceError(400, 'Pick the supplier');
    const input = await chainInput(req);
    const preview = await previewPayment(input);
    refuseFlagOffAllocations(ctx, preview);
    if (preview.allocations.some((a) => !ctx.fullAccess.has(a.restaurantId))) throw new ServiceError(403, 'One of those outlets is view-only for your chain account');
    const doc = await createPayment(input);
    await record(req, { groupId: req.user.groupId, action: 'finance.supplier_paid', target: { type: 'supplier_payment', id: doc._id, label: 'Supplier payment' }, amount: doc.amount });
    res.status(201).json(doc);
  } catch (err) { fail(res, next, err); }
}

export async function voidChainPayment(req, res, next) {
  try {
    const ctx = await loadContext(req);
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id))) throw new ServiceError(400, 'Invalid id');
    // Voiding puts money back on every bill it paid — a view-only branch's bills
    // included — so it needs the same full access paying it did.
    const target = await SupplierPayment.findOne({ _id: req.params.id, groupId: ctx.group._id }).select('allocations').lean();
    if (target && target.allocations.some((a) => !ctx.fullAccess.has(String(a.restaurantId)))) {
      throw new ServiceError(403, 'This payment paid bills at an outlet that is view-only for your chain account');
    }
    const actor = await resolveActor(req);
    const userId = req.user?.id && mongoose.Types.ObjectId.isValid(req.user.id) ? oid(req.user.id) : null;
    const doc = await voidPayment({ paymentId: req.params.id, scope: { groupId: String(req.user.groupId) }, actor: { userId, name: actor.name }, reason: req.body?.reason });
    await record(req, { groupId: req.user.groupId, action: 'finance.supplier_payment_voided', target: { type: 'supplier_payment', id: doc._id, label: 'Supplier payment' }, amount: doc.amount });
    res.json(doc);
  } catch (err) { fail(res, next, err); }
}

/**
 * Apply a payment's advance to open bills from the chain console. A head-office
 * payment (this group's) applies across its chain supplier's linked outlets; an
 * outlet payment applies at its own outlet, which must be a flag-on branch with
 * full access. Either way it is refused (nothing written) if the advance would
 * land on a branch that is flag-off or view-only for this chain account.
 */
export async function applyChainAdvance(req, res, next) {
  try {
    const ctx = await loadContext(req);
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id))) throw new ServiceError(400, 'Invalid id');
    const pay = await SupplierPayment.findById(req.params.id).select('groupId restaurantId').lean();
    let scope;
    if (pay?.groupId && String(pay.groupId) === String(ctx.group._id)) scope = { groupId: String(ctx.group._id) };
    else if (pay?.restaurantId && ctx.branchIds.includes(String(pay.restaurantId))) scope = { restaurantId: String(pay.restaurantId) };
    else throw new ServiceError(404, 'Payment not found');
    if (scope.restaurantId && !ctx.fullAccess.has(scope.restaurantId)) throw new ServiceError(403, 'That outlet is view-only for your chain account');
    const pv = await previewAdvance({ paymentId: req.params.id, scope });
    refuseFlagOffAllocations(ctx, pv);
    if (pv.allocations.some((a) => !ctx.fullAccess.has(a.restaurantId))) throw new ServiceError(403, 'One of those outlets is view-only for your chain account');
    const doc = await applyAdvance({ paymentId: req.params.id, scope });
    await record(req, { groupId: req.user.groupId, action: 'finance.supplier_advance_applied', target: { type: 'supplier_payment', id: doc._id, label: 'Supplier payment' }, amount: doc.amount });
    res.json(doc);
  } catch (err) { fail(res, next, err); }
}

export async function getChainPurchases(req, res, next) {
  try {
    const ctx = await loadContext(req);
    const q = req.query || {};
    if (!q.from || !q.to) throw new ServiceError(400, 'Pick a date range');
    const ids = q.restaurantId ? ctx.branchIds.filter((id) => id === String(q.restaurantId)) : ctx.branchIds;
    const tz = ctx.branches[0]?.settings?.timezone || 'Asia/Kolkata';
    const out = await purchaseLedger({
      restaurantIds: ids, from: dateRangeInTZ(String(q.from), tz).start, to: dateRangeInTZ(String(q.to), tz).end,
      supplierId: q.supplierId, item: q.item, mode: q.mode, page: q.page, all: q.all === '1',
    });
    res.json({ ...out, matchedBy: 'name', rows: out.rows.map((r) => ({ ...r, branchName: ctx.nameOf.get(r.restaurantId) || '' })) });
  } catch (err) { fail(res, next, err); }
}
