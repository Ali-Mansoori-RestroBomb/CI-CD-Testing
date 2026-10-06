import { deliveriesOf } from './poTimeline.js';

/**
 * Supplier ledger read model (spec 2026-10-05 §15). Pure: no DB, no clock.
 * Inputs are lean documents from supplierBooks.js. Money is integer paise
 * inside, rupees at the edges.
 */

export const toPaise = (n) => Math.round((Number(n) || 0) * 100);
export const toRupees = (p) => p / 100;
const DAY = 86400000;
const KIND_ORDER = { opening: 0, advance: 0, bill: 1, delivery: 1, credit_purchase: 1, spot_purchase: 1, payment: 2, bill_void: 2 };
const MODE_LABEL = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank transfer' };

const byDate = (a, b) => (a.at - b.at) || (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const termsOf = (s) => (Number.isInteger(s?.paymentTermsDays) && s.paymentTermsDays >= 0 ? s.paymentTermsDays : null);
const plusDays = (at, days) => (days === null ? null : new Date(at.getTime() + days * DAY));
const str = (v) => (v === null || v === undefined ? null : String(v));

export function buildEntries({ supplier, bills = [], pos = [], expenses = [] }) {
  const cutoff = supplier.openingBalanceAt ? new Date(supplier.openingBalanceAt) : null;
  const live = (at) => !cutoff || at >= cutoff;
  const terms = termsOf(supplier);
  const entries = [];
  const pending = [];

  const postedIds = new Set(bills.filter((b) => b.status === 'posted').map((b) => String(b._id)));
  for (const b of bills) {
    if (!b.postedAt || !['posted', 'voided'].includes(b.status)) continue;
    const at = new Date(b.invoiceDate || b.postedAt);
    if (!live(at)) continue;
    const no = b.invoiceNumber || '(no number)';
    const voided = b.status === 'voided';
    const amount = toPaise(b.totals?.grandTotal);
    const ref = { billId: String(b._id), invoiceNumber: b.invoiceNumber || null };
    entries.push({
      id: `bill:${b._id}`, kind: 'bill', side: 'debit', at, amount, settles: !voided, label: `Bill ${no}`,
      dueAt: b.dueDate ? new Date(b.dueDate) : plusDays(at, terms), ref, poId: str(b.poId), allocations: [],
      ...(voided ? { voided: true } : {}),
    });
    if (voided) {
      entries.push({
        id: `void:${b._id}`, kind: 'bill_void', side: 'credit', at: new Date(b.voidedAt || at), amount, settles: false,
        label: `Bill ${no} voided`, dueAt: null, ref, poId: null, allocations: [],
      });
    }
  }

  for (const p of pos) {
    let cover = toPaise(bills
      .filter((b) => b.status === 'posted' && str(b.poId) === String(p._id) && (b.receiptSeq === null || b.receiptSeq === undefined))
      .reduce((s, b) => s + (Number(b.totals?.taxable) || 0), 0));
    for (const d of deliveriesOf(p)) {
      if (d.invoiceId && postedIds.has(String(d.invoiceId))) continue;
      // A posted bill naming this PO and receipt bills it even if the
      // receipt's invoiceId write never landed.
      if (bills.some((b) => b.status === 'posted' && str(b.poId) === String(p._id) && b.receiptSeq === d.seq)) continue;
      let amount = toPaise(d.value);
      const covered = Math.min(cover, amount);
      cover -= covered;
      amount -= covered;
      const at = new Date(d.at);
      if (amount <= 0 || !live(at)) continue;
      entries.push({
        id: `delivery:${p._id}:${d.seq}`, kind: 'delivery', side: 'debit', at, amount, settles: true,
        label: d.seq === 0 ? `${p.poNumber} earlier delivery — no bill yet` : `${p.poNumber} delivery ${d.seq} — no bill yet`,
        dueAt: plusDays(at, terms), ref: { poId: String(p._id), poNumber: p.poNumber, seq: d.seq }, poId: String(p._id), allocations: [],
      });
    }
  }

  for (const e of expenses) {
    const at = new Date(e.occurredAt);
    if (!live(at)) continue;
    const amount = toPaise(e.amount);
    const note = (e.notes || '').trim();
    if (e.approval?.status === 'pending') {
      pending.push({ expenseId: String(e._id), at, amount: toRupees(amount), label: note || 'Payment awaiting approval' });
      continue;
    }
    const ref = { expenseId: String(e._id), mode: e.paymentMode };
    if (e.paymentMode === 'credit') {
      entries.push({
        id: `exp:${e._id}`, kind: 'credit_purchase', side: 'debit', at, amount, settles: true,
        label: note ? `Bought on credit · ${note}` : 'Bought on credit', dueAt: plusDays(at, terms), ref, poId: null, allocations: [],
      });
      continue;
    }
    const spot = Array.isArray(e.inventoryItems) && e.inventoryItems.length > 0;
    if (spot) {
      entries.push({
        id: `spot:${e._id}`, kind: 'spot_purchase', side: 'debit', at, amount, settles: false,
        label: 'Bought and paid on the spot', dueAt: null, ref, poId: null, allocations: [],
      });
    }
    entries.push({
      id: `exp:${e._id}`, kind: 'payment', side: 'credit', at, amount, settles: !spot,
      label: `Payment · ${MODE_LABEL[e.paymentMode] || e.paymentMode}${note ? ` · ${note}` : ''}`,
      dueAt: null, ref, poId: str(e.poId),
      allocations: (e.invoiceAllocations || []).map((a) => ({ invoiceId: String(a.invoiceId), amount: toPaise(a.amount) })),
    });
  }

  // The opening balance stands for everything before RestroBomb, so with no
  // as-of date it sits at the very start: the earlier of supplier creation
  // and the first entry (a back-dated bill must not land before it).
  const ob = toPaise(supplier.openingBalance);
  if (ob !== 0) {
    const first = entries.reduce((m, e) => (e.at < m ? e.at : m), new Date(supplier.createdAt || Date.now()));
    entries.push({
      id: 'opening', kind: ob > 0 ? 'opening' : 'advance', side: ob > 0 ? 'debit' : 'credit',
      at: supplier.openingBalanceAt ? new Date(supplier.openingBalanceAt) : first, amount: Math.abs(ob), settles: true,
      label: ob > 0 ? 'Opening balance' : 'Opening advance', dueAt: null, ref: {}, poId: null, allocations: [],
    });
  }

  entries.sort(byDate);
  return { entries, pending };
}

export function settle(entries) {
  const debits = entries.filter((e) => e.side === 'debit' && e.settles);
  const left = new Map(debits.map((d) => [d.id, d.amount]));
  const take = (id, want) => {
    const have = left.get(id) || 0;
    const t = Math.min(have, Math.max(0, want));
    if (t > 0) left.set(id, have - t);
    return t;
  };
  let pool = 0;
  for (const c of entries.filter((e) => e.side === 'credit' && e.settles)) {
    let rem = c.amount;
    for (const a of c.allocations) {
      if (rem <= 0) break;
      rem -= take(`bill:${a.invoiceId}`, Math.min(a.amount, rem));
    }
    if (c.poId) {
      for (const d of debits) {
        if (rem <= 0) break;
        if (d.poId === c.poId) rem -= take(d.id, rem);
      }
    }
    pool += rem;
  }
  for (const d of debits) {
    if (pool <= 0) break;
    pool -= take(d.id, pool);
  }
  return { outstanding: left, advance: pool };
}

function ageingOf(entries, outstanding, now) {
  const ageing = { d0_30: 0, d31_60: 0, d61_90: 0, d90p: 0 };
  let overdue = 0;
  for (const e of entries) {
    const o = outstanding.get(e.id) || 0;
    if (e.side !== 'debit' || o <= 0) continue;
    const days = Math.floor((now - e.at) / DAY);
    const key = days <= 30 ? 'd0_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'd90p';
    ageing[key] += o;
    if (e.dueAt && e.dueAt < now) overdue += o;
  }
  for (const k of Object.keys(ageing)) ageing[k] = toRupees(ageing[k]);
  return { ageing, overdue: toRupees(overdue) };
}

const signed = (e) => (e.side === 'debit' ? e.amount : -e.amount);

function billRows(entries, outstanding) {
  return entries
    .filter((e) => e.kind === 'bill' && e.settles)
    .map((e) => {
      const o = outstanding.get(e.id) || 0;
      return {
        billId: e.ref.billId, invoiceNumber: e.ref.invoiceNumber, invoiceDate: e.at, dueAt: e.dueAt,
        amount: toRupees(e.amount), paid: toRupees(e.amount - o), outstanding: toRupees(o),
        status: o === 0 ? 'paid' : o < e.amount ? 'partial' : 'unpaid',
      };
    });
}

export function ledgerView({ supplier, bills, pos, expenses, from = null, to = null, now }) {
  const { entries, pending } = buildEntries({ supplier, bills, pos, expenses });
  const { outstanding, advance } = settle(entries);
  let running = 0;
  for (const e of entries) if (from && e.at < from) running += signed(e);
  const openingBalance = running;
  let debit = 0;
  let credit = 0;
  const rows = [];
  for (const e of entries) {
    if ((from && e.at < from) || (to && e.at >= to)) continue;
    running += signed(e);
    if (e.side === 'debit') debit += e.amount; else credit += e.amount;
    rows.push({
      id: e.id, kind: e.kind, at: e.at, label: e.label, ref: e.ref, dueAt: e.dueAt,
      debit: e.side === 'debit' ? toRupees(e.amount) : 0, credit: e.side === 'credit' ? toRupees(e.amount) : 0,
      balance: toRupees(running), ...(e.voided ? { voided: true } : {}),
      // Spot-purchase payments reverse stock and PO cash-on-receipt payments
      // mark the PO paid when voided, so those are voided from Expenses only.
      voidable: e.kind === 'payment' && e.settles && !e.poId,
    });
  }
  const balance = entries.reduce((s, e) => s + signed(e), 0);
  const { ageing, overdue } = ageingOf(entries, outstanding, now);
  return {
    supplierId: String(supplier._id), name: supplier.name, paymentTermsDays: termsOf(supplier),
    openingBalance: toRupees(openingBalance), entries: rows, closingBalance: toRupees(running),
    totals: { debit: toRupees(debit), credit: toRupees(credit) },
    balance: toRupees(balance), advance: toRupees(advance), overdue, ageing,
    bills: billRows(entries, outstanding), pending,
  };
}

export function summaryRow({ supplier, bills, pos, expenses, from = null, to = null, now }) {
  const { entries } = buildEntries({ supplier, bills, pos, expenses });
  const { outstanding, advance } = settle(entries);
  const inRange = (e) => (!from || e.at >= from) && (!to || e.at < to);
  let purchases = 0;
  let paid = 0;
  let lastBillAt = null;
  for (const e of entries) {
    if (e.kind === 'bill' && e.settles && (!lastBillAt || e.at > lastBillAt)) lastBillAt = e.at;
    if (!inRange(e)) continue;
    if (['delivery', 'credit_purchase', 'spot_purchase'].includes(e.kind) || (e.kind === 'bill' && e.settles)) purchases += e.amount;
    if (e.kind === 'payment') paid += e.amount;
  }
  const { ageing, overdue } = ageingOf(entries, outstanding, now);
  return {
    supplierId: String(supplier._id), name: supplier.name, isActive: supplier.isActive !== false,
    purchases: toRupees(purchases), paid: toRupees(paid),
    balance: toRupees(entries.reduce((s, e) => s + signed(e), 0)), advance: toRupees(advance),
    overdue, lastBillAt, ageing,
  };
}

export function billPaymentMap(books) {
  const { entries } = buildEntries(books);
  const { outstanding } = settle(entries);
  return new Map(billRows(entries, outstanding).map((b) => [b.billId, { status: b.status, paid: b.paid, outstanding: b.outstanding }]));
}

/** Oldest-due posted bills first, up to the amount (spec §15.3). */
export function defaultAllocations(books, amountRupees) {
  const { entries } = buildEntries(books);
  const { outstanding } = settle(entries);
  let rem = toPaise(amountRupees);
  const out = [];
  const open = entries
    .filter((e) => e.kind === 'bill' && e.settles && (outstanding.get(e.id) || 0) > 0)
    .sort((a, b) => ((a.dueAt || a.at) - (b.dueAt || b.at)) || (a.at - b.at));
  for (const e of open) {
    if (rem <= 0) break;
    const t = Math.min(rem, outstanding.get(e.id));
    out.push({ invoiceId: e.ref.billId, amount: toRupees(t) });
    rem -= t;
  }
  return out;
}
