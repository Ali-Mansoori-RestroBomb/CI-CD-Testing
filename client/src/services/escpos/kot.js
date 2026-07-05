import { EscPos, rule } from './builder.js';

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
  p.line(`Order: ${order?.orderNumber || ''}`);
  if (order?.tokenNumber != null) p.line(`Token: ${order.tokenNumber}`);
  p.line(fmtTime(order?.createdAt, tz));
  p.line(rule());
  for (const it of (order?.items || [])) {
    p.size(true, true).line(`${it.quantity || 1} x ${it.name || ''}`).size(false, false);
    const notes = it.specialInstructions || it.notes;
    if (notes) p.line(`   >> ${notes}`);
    (it.modifiers || it.addons || []).forEach((m) => p.line(`   + ${m?.name || m}`));
  }
  p.line(rule());
  if (order?.notes) p.line(`Note: ${order.notes}`);
  p.feed(3).cut();
  return p.build();
}
