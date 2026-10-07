/** PO tracking read model (spec §5.5, item #12). Pure. */

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;

/** Per line: quantity received but not in any receipt (received before receipts existed). */
function untracked(po) {
  const tracked = new Map();
  for (const rc of po.receipts || []) {
    for (const l of rc.lines) tracked.set(String(l.lineId), (tracked.get(String(l.lineId)) || 0) + (Number(l.arrived) || 0));
  }
  return (po.lines || [])
    .map((l) => ({ line: l, qty: r3((Number(l.receivedQty) || 0) - (tracked.get(String(l._id)) || 0)) }))
    .filter((u) => u.qty > 0.0005);
}

function receivedValue(po) {
  const lineCost = new Map((po.lines || []).map((l) => [String(l._id), Number(l.unitCost) || 0]));
  const fromReceipts = (po.receipts || []).reduce((s, rc) => s + rc.lines.reduce(
    (t, l) => t + (Number(l.arrived) || 0) * (l.unitCost ?? lineCost.get(String(l.lineId)) ?? 0), 0), 0);
  const fromBefore = untracked(po).reduce((s, u) => s + u.qty * (Number(u.line.unitCost) || 0), 0);
  return r2(fromReceipts + fromBefore);
}

/**
 * Each delivery on a PO with its pre-tax value, oldest first (spec §15.1).
 * seq 0 = quantity received before receipts were tracked, dated at the first
 * receipt (or the PO's last update). Zero-value deliveries are dropped.
 */
export function deliveriesOf(po) {
  const lineCost = new Map((po.lines || []).map((l) => [String(l._id), Number(l.unitCost) || 0]));
  const out = [];
  const before = untracked(po);
  if (before.length) {
    out.push({
      seq: 0,
      at: po.receipts?.[0]?.at || po.updatedAt || po.createdAt,
      value: r2(before.reduce((s, u) => s + u.qty * (Number(u.line.unitCost) || 0), 0)),
      invoiceId: null,
    });
  }
  for (const rc of po.receipts || []) {
    out.push({
      seq: rc.seq,
      at: rc.at,
      value: r2(rc.lines.reduce((t, l) => t + (Number(l.arrived) || 0) * (l.unitCost ?? lineCost.get(String(l.lineId)) ?? 0), 0)),
      invoiceId: rc.invoiceId || null,
    });
  }
  return out.filter((d) => d.value > 0);
}

export function invoiceStatusOf(po, bills = []) {
  const billed = r2(bills.filter((b) => b.status === 'posted').reduce((s, b) => s + (Number(b.totals?.taxable) || 0), 0));
  if (billed <= 0) return 'none';
  const received = receivedValue(po);
  return billed >= received - Math.max(1, received * 0.005) ? 'invoiced' : 'partial';
}

export function buildTimeline(po, { bills = [], payments = [] } = {}) {
  const byLine = new Map((po.lines || []).map((l) => [String(l._id), l]));
  const events = [{ kind: 'created', at: po.createdAt }];
  if (po.sentAt) events.push({ kind: 'sent', at: po.sentAt, via: po.sentVia || null });
  if (po.confirmedAt) events.push({ kind: 'confirmed', at: po.confirmedAt, expectedDeliveryAt: po.expectedDeliveryAt || null });
  const before = untracked(po);
  if (before.length) {
    const firstReceipt = po.receipts?.[0]?.at;
    events.push({
      kind: 'received', seq: null, invoiceId: null, beforeTracking: true,
      at: firstReceipt ? new Date(new Date(firstReceipt).getTime() - 1) : po.receivedAt,
      lines: before.map((u) => ({ name: u.line.name, unit: u.line.unit, arrived: u.qty, damaged: po.receipts?.length ? 0 : (u.line.damagedQty || 0) })),
    });
  }
  for (const rc of po.receipts || []) {
    events.push({
      kind: 'received', at: rc.at, seq: rc.seq, invoiceId: rc.invoiceId ? String(rc.invoiceId) : null,
      lines: rc.lines.map((l) => {
        const line = byLine.get(String(l.lineId));
        return { name: line?.name ?? '', unit: line?.unit ?? '', arrived: l.arrived, damaged: l.damaged };
      }),
    });
  }
  for (const b of bills) {
    events.push({
      kind: 'bill', at: b.postedAt || b.createdAt, billId: String(b._id), invoiceNumber: b.invoiceNumber || '',
      status: b.status, grandTotal: b.totals?.grandTotal ?? 0, fileUrl: b.files?.[0]?.url ?? null,
    });
  }
  for (const p of payments) events.push({ kind: 'payment', at: p.occurredAt, amount: p.amount, mode: p.paymentMode });
  return events.filter((e) => e.at).sort((a, b) => new Date(a.at) - new Date(b.at));
}
