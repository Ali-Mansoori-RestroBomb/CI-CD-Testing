import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import Supplier from '../../models/Supplier.js';
import Restaurant from '../../models/Restaurant.js';
import PurchaseOrderV2, { createWithNumber, OPEN_STATUSES } from '../../models/v2/PurchaseOrder.js';
import { buildSuggestions } from '../../services/v2/reorder.js';
import { sendWhatsAppTemplate } from '../../services/whatsapp.service.js';
import { poMessageText, waLink, mailtoLink } from '../../services/v2/poMessage.js';
import { assertRestaurantMatch } from './stock.controller.js';
import SupplierInvoice from '../../models/v2/SupplierInvoice.js';
import Expense from '../../models/Expense.js';
import { invoiceStatusOf, buildTimeline } from '../../services/v2/poTimeline.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const bad = (res, error) => res.status(400).json({ error });
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));

/** Total while nothing has arrived is what was ordered. Once anything has arrived, it is what arrived. */
export function totalOf(lines) {
  const anyReceived = lines.some((l) => (Number(l.receivedQty) || 0) > 0);
  return round2(lines.reduce((s, l) => s + (anyReceived ? Number(l.receivedQty) || 0 : Number(l.orderedQty) || 0) * (Number(l.unitCost) || 0), 0));
}

async function loadOwnedPo(restaurantId, poId) {
  if (!isId(poId)) return null;
  return PurchaseOrderV2.findOne({ _id: poId, restaurantId });
}

/**
 * Validate and snapshot the lines of a draft. Returns { lines } or { error }.
 * Validation happens here, before anything is written, so a bad line never
 * leaves a half-saved draft behind.
 */
async function buildLines(restaurantId, input) {
  if (!Array.isArray(input) || input.length === 0) return { error: 'Add at least one item' };
  const seen = new Set();
  for (const l of input) {
    if (!isId(l?.ingredientId)) return { error: 'Each item needs an ingredient' };
    const key = String(l.ingredientId);
    if (seen.has(key)) return { error: 'An ingredient appears twice. Combine the lines.' };
    seen.add(key);
    const q = Number(l.orderedQty);
    if (!Number.isFinite(q) || q <= 0) return { error: 'Each item needs a quantity above 0' };
    if (l.unitCost !== undefined && l.unitCost !== null) {
      const c = Number(l.unitCost);
      if (!Number.isFinite(c) || c < 0) return { error: 'Price cannot be negative' };
    }
  }
  const ings = await Ingredient.find({ _id: { $in: [...seen] }, restaurantId, isActive: true })
    .select('name unit kind packSize purchaseUnit cost')
    .lean();
  const byId = new Map(ings.map((i) => [String(i._id), i]));
  const lines = [];
  for (const l of input) {
    const ing = byId.get(String(l.ingredientId));
    if (!ing) return { error: 'Ingredient not found' };
    if (ing.kind === 'made') return { error: `${ing.name} is a mix. Make it with Produce; it cannot be ordered.` };
    lines.push({
      ingredientId: ing._id,
      name: ing.name,
      unit: ing.unit,
      purchaseUnit: ing.purchaseUnit || null,
      packSize: Number(ing.packSize) > 0 ? Number(ing.packSize) : null,
      orderedQty: round3(l.orderedQty),
      unitCost: l.unitCost === undefined || l.unitCost === null ? Number(ing.cost) || 0 : Number(l.unitCost),
      suggestedQty: Number.isFinite(Number(l.suggestedQty)) && l.suggestedQty !== null ? round3(l.suggestedQty) : null,
    });
  }
  return { lines };
}

async function checkSupplier(restaurantId, supplierId) {
  if (supplierId === undefined || supplierId === null || supplierId === '') return { supplierId: null };
  if (!isId(supplierId)) return { error: 'Supplier not found' };
  const s = await Supplier.findOne({ _id: supplierId, restaurantId }).select('_id').lean();
  return s ? { supplierId: s._id } : { error: 'Supplier not found' };
}

export async function getSuggestions(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    res.json(await buildSuggestions(restaurantId));
  } catch (err) { next(err); }
}

export async function listOrders(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const filter = { restaurantId };
    if (req.query?.status === 'open') filter.status = { $in: OPEN_STATUSES };
    else if (req.query?.status) filter.status = String(req.query.status);
    if (req.query?.supplierId) {
      if (!mongoose.isValidObjectId(req.query.supplierId)) return res.status(400).json({ error: 'Supplier not found' });
      filter.supplierId = req.query.supplierId;
    }
    // _id breaks createdAt ties: two POs made in the same millisecond must still list in a stable order.
    const orders = await PurchaseOrderV2.find(filter).sort({ createdAt: -1, _id: -1 }).limit(200).lean();
    res.json({ orders });
  } catch (err) { next(err); }
}

export async function getOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const po = await loadOwnedPo(restaurantId, req.params.poId);
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    res.json(po);
  } catch (err) { next(err); }
}

export async function createOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const sup = await checkSupplier(restaurantId, req.body?.supplierId);
    if (sup.error) return bad(res, sup.error);
    const built = await buildLines(restaurantId, req.body?.lines);
    if (built.error) return bad(res, built.error);
    const po = await createWithNumber({
      restaurantId,
      supplierId: sup.supplierId,
      source: req.body?.source === 'suggested' ? 'suggested' : 'manual',
      lines: built.lines,
      totalAmount: totalOf(built.lines),
      notes: req.body?.notes ? String(req.body.notes).slice(0, 1000) : undefined,
      createdBy: req.user?.id,
    });
    res.status(201).json(po);
  } catch (err) { next(err); }
}

export async function updateOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const po = await loadOwnedPo(restaurantId, req.params.poId);
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    if (po.status !== 'draft') return res.status(409).json({ error: 'Only a draft can be edited' });

    const set = {};
    if (req.body?.supplierId !== undefined) {
      const sup = await checkSupplier(restaurantId, req.body.supplierId);
      if (sup.error) return bad(res, sup.error);
      set.supplierId = sup.supplierId;
    }
    if (req.body?.lines !== undefined) {
      const built = await buildLines(restaurantId, req.body.lines);
      if (built.error) return bad(res, built.error);
      set.lines = built.lines;
      set.totalAmount = totalOf(built.lines);
    }
    if (req.body?.notes !== undefined) set.notes = String(req.body.notes || '').slice(0, 1000);

    // Conditional on status so an edit cannot land on an order that was sent while the sheet was open.
    // Bumps receiveSeq: this is the only write besides a receive that changes
    // `lines`, so a receive that read the draft before this edit is refused
    // by its receiveSeq claim instead of overwriting the edit.
    const updated = await PurchaseOrderV2.findOneAndUpdate(
      { _id: po._id, restaurantId, status: 'draft' }, { $set: set, $inc: { receiveSeq: 1 } }, { new: true },
    );
    if (!updated) return res.status(409).json({ error: 'Only a draft can be edited' });
    res.json(updated);
  } catch (err) { next(err); }
}

export async function cancelOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.params.poId)) return res.status(404).json({ error: 'Purchase order not found' });
    const updated = await PurchaseOrderV2.findOneAndUpdate(
      { _id: req.params.poId, restaurantId, status: { $in: ['draft', 'sent'] } },
      { $set: { status: 'cancelled' } },
      { new: true },
    );
    if (updated) return res.json(updated);
    const exists = await PurchaseOrderV2.exists({ _id: req.params.poId, restaurantId });
    if (!exists) return res.status(404).json({ error: 'Purchase order not found' });
    return res.status(409).json({ error: 'Part of this order has arrived. Receive the rest, or tap "Close — nothing more coming".' });
  } catch (err) { next(err); }
}

/**
 * POST /purchasing/orders/:poId/close — a partial PO where the rest is never
 * coming (short-shipped, or the damaged part will not be replaced). It
 * becomes `received` as it stands: no stock moves and no ledger row is
 * written, because every receipt already moved its own stock. Bumps
 * receiveSeq so a ReceiveSheet still open on the old PO gets a 409.
 */
export async function closeOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.params.poId)) return res.status(404).json({ error: 'Purchase order not found' });
    const updated = await PurchaseOrderV2.findOneAndUpdate(
      { _id: req.params.poId, restaurantId, status: 'partial' },
      { $set: { status: 'received', receivedAt: new Date() }, $inc: { receiveSeq: 1 } },
      { new: true },
    );
    if (updated) return res.json(updated);
    const exists = await PurchaseOrderV2.exists({ _id: req.params.poId, restaurantId });
    if (!exists) return res.status(404).json({ error: 'Purchase order not found' });
    return res.status(409).json({ error: 'Only a partly received order can be closed' });
  } catch (err) { next(err); }
}

// Test seam: the real sender makes a network call to Meta.
let whatsappSender = null;
export function __setWhatsAppSender(fn) { whatsappSender = fn; }
const sendTemplate = (...args) => (whatsappSender || sendWhatsAppTemplate)(...args);

const SEND_VIA = new Set(['whatsapp', 'email', 'manual']);

/**
 * POST /purchasing/orders/:poId/send
 *
 * Free-form WhatsApp (sendWhatsApp) only reaches a number that messaged us in
 * the last 24 hours. A vendor almost never has, so the server sends only via
 * a pre-approved template, and only when META_WA_PO_TEMPLATE names one. In
 * every other case it hands back the text and share links. The owner sends
 * from their own phone, then confirms with mark-sent.
 * A PO is never marked sent on an unconfirmed send (spec §10).
 */
export async function sendOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const via = SEND_VIA.has(req.body?.via) ? req.body.via : 'manual';
    const po = await loadOwnedPo(restaurantId, req.params.poId);
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    if (po.status !== 'draft') return res.status(409).json({ error: 'This order has already been sent' });

    const [restaurant, supplier] = await Promise.all([
      Restaurant.findById(restaurantId).select('name').lean().catch(() => null),
      po.supplierId ? Supplier.findOne({ _id: po.supplierId, restaurantId }).select('name phone email').lean() : null,
    ]);
    const restaurantName = restaurant?.name || 'our restaurant';
    const text = poMessageText({ restaurantName, poNumber: po.poNumber, lines: po.lines, notes: po.notes });
    const links = {
      waLink: waLink(supplier?.phone, text),
      mailto: mailtoLink(supplier?.email, `Order ${po.poNumber} from ${restaurantName}`, text),
    };

    const template = process.env.META_WA_PO_TEMPLATE;
    if (via === 'whatsapp' && template && supplier?.phone) {
      const itemsText = po.lines.map((l) => `${l.name} ${l.orderedQty} ${l.unit}`).join(', ');
      const ok = await sendTemplate(supplier.phone, template, [
        { type: 'body', parameters: [
          { type: 'text', text: restaurantName },
          { type: 'text', text: po.poNumber },
          { type: 'text', text: itemsText.slice(0, 900) },
        ] },
      ]);
      if (!ok) {
        return res.status(502).json({ error: 'WhatsApp did not accept the message. The order is still a draft. Send it from your phone instead.', text, ...links });
      }
      const sent = await PurchaseOrderV2.findOneAndUpdate(
        { _id: po._id, restaurantId, status: 'draft' },
        { $set: { status: 'sent', sentVia: 'whatsapp', sentAt: new Date() } },
        { new: true },
      );
      return res.json({ delivered: true, text, ...links, po: sent });
    }

    return res.json({ delivered: false, text, ...links, po });
  } catch (err) { next(err); }
}

/** POST /purchasing/orders/:poId/mark-sent — the owner says it went, after a share. */
export async function markSent(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const via = SEND_VIA.has(req.body?.via) ? req.body.via : 'manual';
    if (!isId(req.params.poId)) return res.status(404).json({ error: 'Purchase order not found' });
    const po = await PurchaseOrderV2.findOneAndUpdate(
      { _id: req.params.poId, restaurantId, status: 'draft' },
      { $set: { status: 'sent', sentVia: via, sentAt: new Date() } },
      { new: true },
    );
    if (po) return res.json(po);
    const exists = await PurchaseOrderV2.exists({ _id: req.params.poId, restaurantId });
    return exists
      ? res.status(409).json({ error: 'This order has already been sent' })
      : res.status(404).json({ error: 'Purchase order not found' });
  } catch (err) { next(err); }
}

/** POST /purchasing/orders/:poId/confirm — the vendor replied; record when it will arrive. */
export async function confirmOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const when = new Date(req.body?.expectedDeliveryAt);
    if (Number.isNaN(when.getTime())) return bad(res, 'Pick the delivery date');
    if (!isId(req.params.poId)) return res.status(404).json({ error: 'Purchase order not found' });
    const po = await PurchaseOrderV2.findOneAndUpdate(
      { _id: req.params.poId, restaurantId, status: { $in: ['sent', 'partial'] } },
      { $set: { confirmedAt: new Date(), expectedDeliveryAt: when } },
      { new: true },
    );
    if (po) return res.json(po);
    const exists = await PurchaseOrderV2.exists({ _id: req.params.poId, restaurantId });
    return exists
      ? res.status(409).json({ error: 'Send the order before confirming it' })
      : res.status(404).json({ error: 'Purchase order not found' });
  } catch (err) { next(err); }
}

/** GET /purchasing/orders/:poId/timeline — PO tracking read model (spec §5.5, #12). */
export async function getTimeline(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.params.poId)) return res.status(404).json({ error: 'Purchase order not found' });
    const po = await PurchaseOrderV2.findOne({ _id: req.params.poId, restaurantId }).lean();
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    // Every cash receipt books its own Expense (paidExpenseId keeps only the last), so list them all.
    const [bills, payments] = await Promise.all([
      SupplierInvoice.find({ restaurantId, poId: po._id }).sort({ createdAt: 1 })
        .select('invoiceNumber invoiceDate status totals files.url createdAt postedAt').lean(),
      Expense.find({ restaurantId, poId: po._id, type: 'expense', 'voided.isVoided': { $ne: true } })
        .sort({ occurredAt: 1 }).select('occurredAt amount paymentMode').lean(),
    ]);
    res.json({ events: buildTimeline(po, { bills, payments }), invoiceStatus: invoiceStatusOf(po, bills), bills });
  } catch (err) { next(err); }
}
