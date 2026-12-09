import { EscPos, rule, WIDTH } from './builder.js';

const fmtTime = (ts, tz) => {
  try { return new Date(ts || Date.now()).toLocaleString('en-IN', { timeZone: tz || 'Asia/Kolkata' }); }
  catch { return new Date(ts || Date.now()).toLocaleString(); }
};

/** Client-side KOT (mirrors kot.service.buildEscPosKOT essentials — no prices). */
export function buildKotBytes(order, restaurant, opts = {}) {
  const tz = restaurant?.settings?.timezone;
  const p = new EscPos();
  p.align('center').bold(true).line('*** KOT ***');
  if (opts.isReprint) p.line('(REPRINT)');
  const channel = order?.orderType === 'counter'
    ? 'TAKEAWAY / COUNTER'
    : (order?.tableNumber ? `TABLE ${order.tableNumber}` : 'DINE-IN');
  p.line(channel).bold(false);
  p.align('left').line(rule());
  // An order punched offline has no real number yet — the server assigns one at replay.
  // Its device reference ("A-3") is printed instead, big, because during an outage that
  // is the only thing the counter and the kitchen can match on.
  const ref = order?.offlineRef || order?.offline?.ref;
  if (order?.orderNumber) p.line(`Order: ${order.orderNumber}`);
  if (ref) p.bold(true).size(true, true).line(ref).size(false, false).bold(false);
  if (order?.tokenNumber != null) p.line(`Token: ${order.tokenNumber}`);
  // TokenTabSheet's "Name or note (e.g. blue shirt)" field saves onto order.customerName —
  // mirrors the server-side builder's "For:" header line (kot.service.js).
  if (order?.customerName) {
    const label = 'For: ';
    p.line(`${label}${String(order.customerName).slice(0, Math.max(1, WIDTH - label.length))}`);
  }
  p.line(fmtTime(order?.createdAt, tz));
  p.line(rule());
  for (const it of (order?.items || [])) {
    p.size(true, true).line(`${it.quantity || 1} x ${it.name || ''}`).size(false, false);
    const notes = it.instructions || it.specialInstructions || it.notes;
    if (notes) p.line(`   >> ${notes}`);
    (it.modifiers || it.addons || []).forEach((m) => p.line(`   + ${m?.name || m}`));
  }
  p.line(rule());
  if (order?.notes) p.line(`Note: ${order.notes}`);
  p.feed(3).cut();
  return p.build();
}
