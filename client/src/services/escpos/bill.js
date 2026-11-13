import { EscPos, rule, money, pad } from './builder.js';
import { mergeBillLines } from '../billLines.js';

const fmtTime = (ts, tz) => {
  try { return new Date(ts || Date.now()).toLocaleString('en-IN', { timeZone: tz || 'Asia/Kolkata' }); }
  catch { return new Date(ts || Date.now()).toLocaleString(); }
};

function header(p, restaurant) {
  p.align('center').bold(true).size(false, true).line(restaurant?.name || 'RestroBomb').size(false, false).bold(false);
  if (restaurant?.address) p.line(restaurant.address);
  if (restaurant?.gstNumber) p.line(`GSTIN: ${restaurant.gstNumber}`);
  p.line('BILL');
}

function items(p, list) {
  p.align('left').line(rule());
  let subtotal = 0;
  // One line per dish, not one per punch — see billLines.js. Voided lines are
  // dropped here, not inside mergeBillLines: that helper keeps them so they can
  // never absorb a live sale, and other callers still want to see them. Only
  // the printed BILL hides them, which is what the server has always done
  // (printer.service.js). Fast POS prints through this path instead, so it
  // listed cancelled dishes on the customer's bill — priced right, but there.
  for (const it of mergeBillLines(list).filter((i) => i?.billAdjustment?.voided !== true)) {
    const qty = Number(it.quantity) || 1;
    const price = Number(it.price) || 0;
    const amt = qty * price;
    subtotal += amt;
    p.line(pad(`${qty} x ${(it.name || '').slice(0, 20)}`, money(amt)));
  }
  p.line(rule());
  return subtotal;
}

function footer(p, order, total, tz) {
  p.bold(true).size(false, true).line(pad('TOTAL', money(total))).size(false, false).bold(false);
  const pm = order?.payment?.method || order?.paymentMethod;
  if (pm) p.line(`Paid: ${String(pm).toUpperCase()}`);
  p.align('center').feed(1).line('Thank you!').feed(3).cut();
}

/** Single-order (counter/takeaway) bill from the order object. */
export function buildBillBytes(order, restaurant) {
  const tz = restaurant?.settings?.timezone;
  const p = new EscPos();
  header(p, restaurant);
  p.align('left').line(rule());
  // Offline bill: no server number yet, so the device reference stands in. It stays on
  // the order after sync, so this slip can always be matched back.
  const offlineRef = order?.offlineRef || order?.offline?.ref;
  p.line(`Bill: ${order?.orderNumber || offlineRef || ''}`);
  if (order?.orderNumber && offlineRef) p.line(`Ref: ${offlineRef}`);
  if (order?.customerName) p.line(`Name: ${order.customerName}`);
  p.line(fmtTime(order?.createdAt, tz));
  const subtotal = items(p, order?.items);
  footer(p, order, Number(order?.total) || subtotal, tz);
  return p.build();
}

/** Dine-in session bill built from a bill payload (bill.orders flattened). */
export function buildSessionBillBytes(bill, restaurant) {
  const tz = restaurant?.settings?.timezone;
  const p = new EscPos();
  header(p, restaurant);
  p.align('left').line(rule());
  if (bill?.invoiceNumber) p.line(`Invoice: ${bill.invoiceNumber}`);
  if (bill?.table?.number || bill?.tableNumber) p.line(`Table: ${bill.table?.number || bill.tableNumber}`);
  p.line(fmtTime(bill?.createdAt, tz));
  const allItems = (bill?.orders || []).flatMap((o) => o.items || []);
  const subtotal = items(p, allItems);
  const total = Number(bill?.billSummary?.grandTotal ?? bill?.total ?? subtotal);
  footer(p, { payment: bill?.paymentInfo }, total, tz);
  return p.build();
}
