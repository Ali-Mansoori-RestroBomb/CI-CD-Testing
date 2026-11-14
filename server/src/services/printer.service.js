import net from 'net';
import PrintJob from '../models/PrintJob.js';
import { isItemVoided, computeSessionBill, mergeBillLines } from './sessionBill.service.js';
import { billPaymentState } from '../utils/billPaymentState.js';
import { agentRoom, agentKeyRoom } from '../sockets/rooms.js';
import { areaPrintersFor } from '../utils/areaPrinters.js';
import { notifyPrintFailed } from './printAlerts.service.js';
import { resolvePrinterRedirect, withRerouteHeader, printerName } from './printRedirect.service.js';

let _io = null;
/** Injected from server.js — used to push print jobs to WebSocket print agents (PRINT_MODE=relay). */
export function setPrinterIo(io) {
  _io = io;
}

/**
 * Mongoose projection listing every `Restaurant` field the ESC/POS builders read.
 *
 * **Every bill/KOT/invoice call site MUST load the restaurant with this.** The
 * builders read these fields defensively (`restaurant?.gstin`), so a narrower
 * projection does not throw — it silently prints an incomplete bill. That is
 * exactly how the "UPI QR is missing from the printed bill" bug happened: callers
 * used `.select('name settings')`, so `paymentConfig.upiId` was always undefined
 * and the QR block never ran. No error, no log, just a bill with no QR on it.
 *
 * `printerProjection.test.js` cross-checks this string against the fields actually
 * referenced in printer.service.js / kot.service.js, so adding a field to a receipt
 * without widening this list fails a test instead of a customer's receipt.
 *
 * `logo` is the display/original image; `logoPrint` holds the browser-generated
 * 1-bit derivatives actually sent to the printer.
 */
export const PRINT_RESTAURANT_FIELDS = [
  // `fssai` prints under the GSTIN. Omitting it here is how the UPI QR once
  // silently vanished from every bill: the builder reads the field, the
  // projection does not fetch it, and nothing errors — the line just stops
  // appearing. printerProjection.test.js exists to catch exactly that.
  'name', 'legalName', 'gstin', 'fssai',
  'address', 'addressLine2', 'city', 'state', 'stateCode', 'pincode',
  'owner.phone',
  'paymentConfig.upiId', 'paymentConfig.upiQrImageUrl',
  'logo', 'logoPrint',
  'settings',
  // kot.service.js gates station routing on flags.kotStationRouting. Selected as
  // the whole `flags` object, NOT the subpath: a caller that appends its own
  // `flags` to this list would then hold both a parent and its child, and Mongoose
  // rejects that projection outright ("Path collision at flags") — which took the
  // punch endpoint down in production, since that is where the two meet.
  'flags',
].join(' ');

/**
 * Mongoose projection listing every `Order` field the bill/invoice builders read —
 * directly (printer.service.js) or through the shared bill math (sessionBill.service.js,
 * which computeSessionBill/isItemVoided/etc. all run against the SAME order objects
 * a caller hands them). Same rule as PRINT_RESTAURANT_FIELDS: these fields are read
 * defensively, so a narrower `.select()` does not throw — it silently drops the
 * field off the printed bill.
 *
 * Found via exactly this failure mode: `buildInvoiceBuffer` (table.controller.js,
 * feeding the settle print, the manual "print invoice" button, and the WebUSB
 * invoice endpoint) hand-wrote its own projection and left `tokenNumber` out — so
 * every classic-template bill printed "Bill No.: ORD-0490" instead of the daily
 * token, even though the order had one. Widening the fix while in there surfaced
 * `customerName`, `orderType`, `tableNumber`, `deliveryCharge`, `delivery`, and
 * `manualDiscount` missing from the same query too — the exact class of bug
 * `printerProjection.test.js` exists to catch, just on the Order side this time.
 *
 * KOT-only fields (kotPrints, staffName) are deliberately not in this list —
 * they belong to the KOT reprint path, which already fetches the full,
 * unrestricted order document.
 */
export const PRINT_ORDER_FIELDS = [
  'orderNumber', 'tokenNumber', 'checkNumber',
  'orderType', 'status', 'createdAt',
  'items', 'subtotal', 'total', 'charges', 'roundOff',
  'customerName', 'tableNumber', 'tableLabel', 'billedByName',
  'delivery', 'deliveryCharge', 'isTakeaway', 'dataOrigin',
  'appliedOffer', 'appliedCombos', 'manualDiscount',
  'payment', 'billing',
].join(' ');

/**
 * Thermal receipt print: LAN ESC/POS (TCP 9100) when settings.printerType === 'lan'.
 *
 * When PRINT_MODE=relay (cloud deployment), print jobs are queued in MongoDB
 * instead of direct TCP. A local relay agent polls and delivers them.
 */

let PRINT_MODE = process.env.PRINT_MODE || 'direct'; // 'direct' | 'relay'
/** Allow tests to override after module load (process.env mutation). */
function getPrintMode() { return process.env.PRINT_MODE || PRINT_MODE; }

const ESC = '\x1B';
const GS = '\x1D';

function bufInit() {
  return Buffer.from(`${ESC}@`, 'binary');
}

function bufAlign(n) {
  return Buffer.from(`${ESC}a${String.fromCharCode(n)}`, 'binary');
}

function bufBold(on) {
  return Buffer.from(`${ESC}E${on ? '\x01' : '\x00'}`, 'binary');
}

/** ESC ! n — bit 0x10 enables double-height mode. */
export function bufDoubleHeight(on) {
  return Buffer.from(`${ESC}!${on ? '\x10' : '\x00'}`, 'binary');
}

/** GS B n — n=1 enables white-on-black (inverse) text. */
export function bufInverse(on) {
  return Buffer.from(`${GS}B${on ? '\x01' : '\x00'}`, 'binary');
}

/** GS ( k — print `data` as a scannable QR code (model 2), centered. */
export function bufQr(data) {
  const bytes = Buffer.from(String(data ?? ''), 'utf8');
  const len = bytes.length + 3;
  const pL = len & 0xff;
  const pH = (len >> 8) & 0xff;
  return Buffer.concat([
    Buffer.from([0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]),   // model 2
    Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x06]),         // module size 6
    Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x30]),         // error correction L
    Buffer.concat([Buffer.from([0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30]), bytes]), // store data
    Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),         // print
  ]);
}

/**
 * GS v 0 — print a 1-bit raster bitmap (used for the restaurant logo).
 *
 * `rows` is already packed 1-bit-per-pixel, MSB first, `width / 8` bytes per row —
 * produced in the browser at upload time (see Restaurant.logoPrint) so the server
 * needs no image-decoding dependency.
 *
 * Returns an EMPTY buffer on anything malformed rather than a partial command:
 * a truncated GS v 0 makes the printer consume the following receipt text as
 * pixel data, which garbles the whole bill. No logo beats a shredded receipt.
 *
 * @param {Buffer} rows packed rows, length must be exactly (width/8) * height
 * @param {number} width  dots, must be a multiple of 8
 * @param {number} height dots
 */
export function bufRaster(rows, width, height) {
  const w = Number(width) | 0;
  const h = Number(height) | 0;
  if (!Buffer.isBuffer(rows) || w <= 0 || h <= 0 || w % 8 !== 0) return Buffer.alloc(0);

  const bytesPerRow = w / 8;
  if (rows.length !== bytesPerRow * h) return Buffer.alloc(0);

  return Buffer.concat([
    Buffer.from([
      0x1d, 0x76, 0x30, 0x00,               // GS v 0, m=0 (normal density)
      bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, // xL xH — width in BYTES
      h & 0xff, (h >> 8) & 0xff,            // yL yH — height in dots
    ]),
    rows,
  ]);
}

function bufLine(text) {
  const s = String(text ?? '').replace(/[^\x20-\x7E\n\r]/g, '?');
  return Buffer.from(`${s}\n`, 'utf8');
}

// ── Thermal layout helpers ────────────────────────────────────────────────────
/**
 * Only two thermal paper sizes exist: 58mm ("2 inch") and 80mm ("3 inch").
 * Everything printed at 32 columns before `settings.paperWidth` existed, so 32
 * stays the default and an unset store's receipts are byte-identical to before.
 */
const RECEIPT_WIDTH = 32;
const COLS_BY_MM = { 58: 32, 80: 48 };
/** Printable dots per width — used to size the logo raster (GS v 0). */
export const PRINTER_DOTS = { 58: 384, 80: 576 };

/** Columns for a store's paper. Unknown/unset falls back to 32, never a broken layout. */
export function receiptCols(restaurant) {
  return COLS_BY_MM[restaurant?.settings?.paperWidth] ?? RECEIPT_WIDTH;
}

/**
 * The variant worth printing beside a dish — a SIZE the customer chose, never the
 * seating zone.
 *
 * AC / non-AC is a pricing zone derived from the table, not something anyone
 * ordered, so "(AC)" after every line is noise on a bill and meaningless to the
 * kitchen. La Tinns asked for it gone 2026-11-13; their menu carries no AC
 * pricing at all any more, yet the label still rode along on every line.
 * Matched on the KEY, so a real size that happens to be labelled "AC" still
 * prints, and any other variant (Large, Half) is untouched.
 */
const ZONE_VARIANT_KEYS = new Set(['ac', 'non_ac']);
export function printableVariant(it) {
  if (!it?.variantLabel) return '';
  if (ZONE_VARIANT_KEYS.has(String(it.variantKey || '').toLowerCase())) return '';
  return it.variantLabel;
}

function sepLine(cols = RECEIPT_WIDTH) {
  return bufLine('-'.repeat(cols));
}
/** A left label + a right value, right-aligned to the paper width. */
function rowLine(left, right, cols = RECEIPT_WIDTH) {
  const l = String(left ?? '');
  const r = String(right ?? '');
  if (l.length + r.length + 1 > cols) return bufLine(`${l} ${r}`.trim());
  return bufLine(l + ' '.repeat(cols - l.length - r.length) + r);
}
/**
 * Same two-column row, but only the RIGHT half is bold.
 *
 * The reference slip bolds "Dine In: 30" while leaving "Date: 16/08/26" plain —
 * the table number is what staff scan for. bufBold is a mode toggle rather than
 * a wrapper, so the line is emitted in three writes instead of one; wrapping the
 * whole rowLine would have bolded the date too.
 */
function rowLineBoldRight(left, right, cols = RECEIPT_WIDTH) {
  const l = String(left ?? '');
  const r = String(right ?? '');
  if (l.length + r.length + 1 > cols) {
    return Buffer.concat([bufBold(true), bufLine(`${l} ${r}`.trim()), bufBold(false)]);
  }
  return Buffer.concat([
    Buffer.from(l + ' '.repeat(cols - l.length - r.length), 'utf8'),
    bufBold(true),
    Buffer.from(r, 'utf8'),
    bufBold(false),
    Buffer.from('\n', 'utf8'),
  ]);
}
/**
 * ── The item table ───────────────────────────────────────────────────────────
 *
 * On 80mm there is room for the four columns a customer expects to read across —
 * ITEM, QTY, PRICE, AMOUNT — the way every printed restaurant bill sets them out.
 * Stacking the name on one line and "1 x 60.00 … Rs.60.00" on the next leaves the
 * right half of a 3 inch roll empty, which is what "take the full space" means.
 *
 * 58mm has no such room: 32 columns minus the three numeric columns leaves six
 * characters for a dish name. So narrow paper keeps the stacked layout it already
 * prints, unchanged, and only wide paper gets the table.
 */
const WIDE_TABLE_MIN_COLS = 40;
const QTY_W = 5, PRICE_W = 10, AMOUNT_W = 11;

export const usesWideItemTable = (cols) => cols >= WIDE_TABLE_MIN_COLS;

const padR = (s, w) => (String(s).length >= w ? String(s).slice(0, w) : String(s) + ' '.repeat(w - String(s).length));
const padL = (s, w) => (String(s).length >= w ? String(s).slice(0, w) : ' '.repeat(w - String(s).length) + String(s));

/** Header row of the wide item table. */
function itemHeaderRow(cols) {
  const nameW = cols - QTY_W - PRICE_W - AMOUNT_W;
  return bufLine(padR('ITEM', nameW) + padL('QTY', QTY_W) + padL('PRICE', PRICE_W) + padL('AMOUNT', AMOUNT_W));
}

/**
 * One item as buffers. Wide paper gets a single table row (name wrapping onto
 * bare continuation lines); narrow paper gets the existing two-line form.
 * Amounts are plain numbers here — the currency symbol lives in the totals, so
 * the columns stay aligned and the width goes to the dish name.
 */
function itemRows(name, qty, rate, amount, cols, money) {
  if (!usesWideItemTable(cols)) {
    return [
      ...wrapText(name, cols).map(bufLine),
      rowLine(`  ${qty} x ${rate.toFixed(2)}`, money(amount), cols),
    ];
  }
  const nameW = cols - QTY_W - PRICE_W - AMOUNT_W;
  const [first, ...rest] = wrapText(name, nameW);
  return [
    bufLine(padR(first, nameW) + padL(String(qty), QTY_W) + padL(rate.toFixed(2), PRICE_W) + padL(amount.toFixed(2), AMOUNT_W)),
    ...rest.map((l) => bufLine(l)),
  ];
}

/** Word-wrap to the paper width (hard-splits any word longer than the width). */
function wrapText(text, width = RECEIPT_WIDTH) {
  const out = [];
  let cur = '';
  for (let word of String(text ?? '').split(/\s+/).filter(Boolean)) {
    while (word.length > width) { if (cur) { out.push(cur); cur = ''; } out.push(word.slice(0, width)); word = word.slice(width); }
    if (!cur) cur = word;
    else if ((cur + ' ' + word).length <= width) cur += ' ' + word;
    else { out.push(cur); cur = word; }
  }
  if (cur) out.push(cur);
  return out.length ? out : [''];
}
function orderTypeLabel(order) {
  if (order?.isTakeaway) return 'TAKE AWAY';
  if (order?.orderType === 'delivery') return 'DELIVERY';
  if (order?.orderType === 'counter') return 'COUNTER';
  return 'DINE IN';
}

function bufCut() {
  // Feed the last lines clear of the cutter BEFORE the full cut. The print head sits
  // ~2-3cm above the blade, so cutting immediately (GS V 0) chops off the footer
  // (totals / GST / thank-you). Five line-feeds ≈ 2cm advances it past the blade.
  return Buffer.from(`\n\n\n\n\n${GS}V\x00`, 'binary');
}

/**
 * Centred logo bitmap for the top of a bill, or [] when there is nothing to print.
 * Gated on `billLayout.showLogo` — a toggle that existed in the Receipt Designer
 * long before anything consumed it.
 */
function logoParts(restaurant, layout) {
  if (layout?.showLogo === false) return [];
  const lp = restaurant?.logoPrint;
  if (!lp?.escpos || !lp.width || !lp.height) return [];
  let raster;
  try {
    raster = Buffer.from(lp.escpos, 'base64');
  } catch (_) {
    return [];
  }
  const buf = bufRaster(raster, lp.width, lp.height);
  return buf.length ? [bufAlign(1), buf, bufLine('')] : [];
}

function currencyLabel(restaurant) {
  const c = restaurant?.settings?.currency;
  if (c === 'INR' || !c) return 'Rs.';
  return `${c} `;
}

/**
 * Single-order bill body in the shared CHADHA'S layout (header → footer + QR),
 * without bufInit/bufCut. Computes CGST/SGST from the order subtotal + gst rate.
 */
/**
 * The moment printed as a bill's date and time.
 *
 * A PAID bill is dated by when it was paid — stamped identically on the session and on
 * every order it settled (`payment.paidAt`) — so the slip handed over at settle and any
 * later reprint carry the same time. Before this the two builders disagreed: the settle
 * path printed the instant it happened to print (`new Date()`) and the reprint path
 * printed when the first round was punched (`createdAt`), so a duplicate never matched
 * its original (Jalaram, bill 157: 21:21 vs 20:55). An unpaid bill has no payment to
 * date it by, so it keeps its previous behaviour: punch time for a single order, the
 * current time for a session bill being requested now.
 */
function billMoment(payment, fallback) {
  const paidAt = payment?.status === 'paid' && payment?.paidAt ? new Date(payment.paidAt) : null;
  return paidAt && !Number.isNaN(paidAt.getTime()) ? paidAt : fallback;
}

/**
 * @param {object} order      the order whose header the slip carries
 * @param {object} restaurant
 * @param {{ sessionOrders?: object[], session?: object }} [opts]
 *   sessionOrders — every round on the table. A dine-in bill covers the SESSION,
 *   not one round: a table that ordered three times has three Order docs, and
 *   billing from one of them under-charges by the rest. Pass the array rather
 *   than a merged pseudo-order, because offer and combo capping in
 *   computeSessionBill is applied PER order.
 *   Omit both for a counter or delivery slip, which really is one order.
 */
export function escPosOrderBody(order, restaurant, opts = {}) {
  const o = order?.toObject?.() ?? order;
  const sym = currencyLabel(restaurant);
  const layout = restaurant?.settings?.billLayout || {};
  const cols = receiptCols(restaurant);
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const supplierName = layout.businessName || restaurant?.legalName || restaurant?.name || 'Restaurant';
  /** 'classic' is the layout Jalaram's owner asked us to match. See the model. */
  const classic = layout.template === 'classic';
  // Classic prints bare amounts — the column header already says Amount, and the
  // reference slip carries the currency once, on the grand total.
  const money = classic
    ? (n) => Number(n || 0).toFixed(2)
    : (n) => `${sym}${Number(n || 0).toFixed(2)}`;
  const parts = [];

  // ── Header (centered) ──
  parts.push(...logoParts(restaurant, layout));
  parts.push(bufAlign(1), bufBold(true), bufDoubleHeight(true), bufLine(supplierName), bufDoubleHeight(false), bufBold(false));
  const address = layout.addressLine
    || [restaurant?.address, restaurant?.addressLine2, [restaurant?.city, restaurant?.state, restaurant?.pincode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  if (address) for (const l of wrapText(address, cols)) parts.push(bufLine(l));
  if (restaurant?.owner?.phone) parts.push(bufLine(`Mob No: ${restaurant.owner.phone}`));
  if (layout.showGSTIN !== false && restaurant?.gstin) {
    parts.push(bufLine(classic ? `GST NO : ${restaurant.gstin}` : `GST No. ${restaurant.gstin}`));
  }

  // ── Meta (left) ──
  // Labelled BILL NO / TABLE NO / DATE block, matching the reference receipt the
  // clients asked us to reproduce. Bare values were ambiguous on a printed slip.
  parts.push(bufAlign(0), sepLine(cols));
  const when = billMoment(o.payment, new Date(o.createdAt || Date.now()));
  const checkNo = o.checkNumber || o.orderNumber || o._id;
  const dateOnly = when.toLocaleDateString('en-IN', { timeZone: tz, day: '2-digit', month: '2-digit', year: '2-digit' });

  if (classic) {
    // Captain who punched this order, printed FIRST in the meta block — the owner
    // asked for the name to be visible at a glance rather than sharing a row with
    // Bill No. further down (which stays put, unchanged, for the reference slip).
    // Additive only: an order with no billedByName (pre-existing orders, or the
    // unauthenticated diner endpoint) prints exactly as before.
    if (o.billedByName) {
      parts.push(bufBold(true), bufLine(`Captain: ${o.billedByName}`), bufBold(false));
    }
    /**
     * Two columns: what the shop needs on the left, what the guest quotes back on
     * the right. `Name:` prints whether or not there is one — the reference slip
     * leaves a ruled line for the cashier to write on.
     */
    if (layout.showCustomerInfo !== false) {
      parts.push(bufLine(`Name: ${o.customerName || ''}`.trimEnd()), sepLine(cols));
    }
    // "Dine In", not "DINE IN" — the reference slip is title case here, and this
    // line sits beside sentence-case labels rather than in the shouty header row.
    const titled = orderTypeLabel(o).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    // tableLabel (e.g. "P-1") wins over the raw spot number — see Order.tableLabel.
    const seat = o.tableLabel || o.tableNumber;
    const seatLabel = seat != null ? `${titled}: ${seat}` : titled;
    parts.push(rowLineBoldRight(`Date: ${dateOnly}`, seatLabel, cols));
    parts.push(bufLine(when.toLocaleTimeString('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false })));
    // Cashier is the point of the left column — a slip nobody signs is a slip
    // nobody owns. Prints the label even when unknown so the columns stay aligned.
    parts.push(rowLine(`Cashier: ${o.billedByName || ''}`.trimEnd(), `Bill No.: ${o.tokenNumber ?? checkNo}`, cols));
  } else {
    if (layout.showCustomerInfo !== false && o.customerName) parts.push(bufLine(`Name: ${o.customerName}`), sepLine(cols));
    parts.push(rowLine(dateOnly, orderTypeLabel(o), cols));
    // Token rides on the BILL NO line — on a counter slip the two are read together.
    parts.push(bufBold(true), bufLine(
      o.tokenNumber != null ? `BILL NO: ${checkNo} / Token: ${o.tokenNumber}` : `BILL NO: ${checkNo}`
    ), bufBold(false));
    if (o.tableLabel || o.tableNumber != null) parts.push(bufLine(`TABLE NO: ${o.tableLabel || o.tableNumber}`));
    parts.push(bufLine(`DATE: ${when.toLocaleString('en-IN', {
      timeZone: tz, day: '2-digit', month: '2-digit', year: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }).replace(/\//g, '-').replace(', ', ' ')}`));
  }
  if (o.orderType === 'delivery' && o.delivery?.address) for (const l of wrapText(`Delivery: ${o.delivery.address}`, cols)) parts.push(bufLine(l));

  // ── Items ──
  parts.push(sepLine(cols), bufBold(true));
  parts.push(usesWideItemTable(cols) ? itemHeaderRow(cols) : rowLine('Item', 'Qty Rate    Amt', cols));
  parts.push(bufBold(false), sepLine(cols));
  let itemsTotal = 0;
  let totalQty = 0;
  const rounds = Array.isArray(opts.sessionOrders) && opts.sessionOrders.length
    ? opts.sessionOrders
    : null;
  // Cancelled rounds are dropped from the ORDERS list, not just the item list —
  // computeSessionBill sums raw subtotals off whatever it is handed, so filtering
  // only the items would print the right lines under the wrong total.
  // The single-order path keeps [o] untouched: reprinting one cancelled order is
  // a deliberate act, and blanking it would be its own surprise.
  const billedOrders = rounds ? rounds.filter((r) => r?.status !== 'cancelled') : [o];
  // One line per dish, not one per punch — see mergeBillLines.
  const billedItems = mergeBillLines(billedOrders.flatMap((r) => r.items || []));
  for (const item of billedItems) {
    if (isItemVoided(item)) continue;
    const qty = Number(item.quantity) || 0;
    const rate = Number(item.price) || 0;
    const amount = qty * rate;
    itemsTotal += amount;
    totalQty += qty;
    const variantSuffix = printableVariant(item);
    const itemName = variantSuffix ? `${item.name || 'Item'} (${variantSuffix})` : (item.name || 'Item');
    parts.push(...itemRows(itemName, qty, rate, amount, cols, money));
    const mods = (item.selectedModifiers || []).map((m) => m.label).filter(Boolean);
    if (mods.length) for (const l of wrapText(mods.join(', '), cols - 2)) parts.push(bufLine(`  ${l}`));
    if (item.instructions) for (const l of wrapText(`Note: ${item.instructions}`, cols - 2)) parts.push(bufLine(`  ${l}`));
  }

  // ── Totals ──
  parts.push(sepLine(cols));
  // Recap line — lets staff reconcile the slip at a glance without re-counting.
  parts.push(bufLine(`ITEMS: ${billedItems.filter((it) => !isItemVoided(it)).length}  QTY: ${totalQty}  AMT: ${itemsTotal.toFixed(2)}`));
  parts.push(sepLine(cols));
  // Every money line below comes from ONE pass of the shared bill engine, the same
  // one settle uses. It used to compute CGST/SGST here off the raw subtotal —
  // ignoring discounts and charges — and then print order.total as the grand total,
  // so a slip with any discount (or any order not yet re-billed) showed tax lines
  // that did not add up to the total printed beneath them.
  const slipBill = computeSessionBill(
    opts.session || (o.manualDiscount ? { manualDiscount: o.manualDiscount } : {}),
    billedOrders,
    restaurant?.settings?.gstRatePercent,
  );
  const subtotal = slipBill.rawSubtotal;
  const billDiscount = slipBill.offerDiscountTotal + slipBill.manualDiscountAmount;
  parts.push(rowLine(`Total Qty: ${totalQty}`, `Sub Total ${money(subtotal)}`, cols));
  if (billDiscount > 0) parts.push(rowLine(slipBill.manualDiscountLabel || 'Discount', `-${money(billDiscount)}`, cols));
  if (layout.showCharges !== false && Array.isArray(o.charges)) for (const ch of o.charges) parts.push(rowLine(ch.name, money(ch.amount), cols));
  if (slipBill.totalTax > 0) {
    // "CGST@2.5 2.5%" on classic: the reference slip names the tax head AND the
    // rate, because a guest querying a bill quotes the head back at you.
    const taxLabel = (head, pct) => (classic ? `${head}@${pct.toFixed(1).replace(/\.0$/, '')} ${pct.toFixed(1)}%` : `${head} ${pct.toFixed(1)}%`);
    parts.push(rowLine(taxLabel('CGST', slipBill.cgstPercent), money(slipBill.cgstAmount), cols));
    parts.push(rowLine(taxLabel('SGST', slipBill.sgstPercent), money(slipBill.sgstAmount), cols));
  }
  // Signed on classic: "+0.24" says which way it went. Unsigned reads as a charge.
  if (slipBill.roundOff !== 0) {
    const ro = classic
      ? `${slipBill.roundOff > 0 ? '+' : '-'}${Math.abs(slipBill.roundOff).toFixed(2)}`
      : money(slipBill.roundOff);
    parts.push(rowLine('Round off', ro, cols));
  }
  if (Number(o.deliveryCharge) > 0) parts.push(rowLine('Delivery', money(o.deliveryCharge), cols));

  const slipGrandTotal = slipBill.grandTotal + (Number(o.deliveryCharge) || 0);
  parts.push(
    sepLine(cols), bufBold(true), bufDoubleHeight(true),
    classic
      // The reference prints "Rs 1087.00" with a space. A real rupee sign is not
      // available: bufLine replaces every non-ASCII byte with '?', which is why
      // currencyLabel returns "Rs." in the first place.
      ? rowLine('Grand Total', `${sym} ${Number(slipGrandTotal || 0).toFixed(2)}`, cols)
      : rowLine('GRAND TOTAL', money(slipGrandTotal), cols),
    bufDoubleHeight(false), bufBold(false),
  );

  // ── Payment ──
  // Always state PAID or UNPAID. This used to print only when settled, so an
  // unpaid slip said nothing and a counter could not tell from the paper whether
  // money had been taken. Inverse (white-on-black) so it survives a glance.
  const pay = billPaymentState(o);
  parts.push(bufAlign(1));
  parts.push(bufBold(true), bufInverse(true), bufLine(` ${pay.statusLabel} `), bufInverse(false), bufBold(false));
  if (pay.methodLabel) parts.push(bufLine(`Paid via ${pay.methodLabel}`));
  if (pay.payAtCounter) parts.push(bufBold(true), bufLine('PAY AT COUNTER'), bufBold(false));
  parts.push(bufAlign(0));

  // Legally required on an Indian food bill. Printed only when the outlet has
  // actually supplied one, at the BOTTOM above the footer — matching the
  // reference printed slip (Jalaram, bill 82), not under the GSTIN in the
  // header where it used to sit.
  if (restaurant?.fssai) parts.push(bufAlign(1), bufLine(`FSSAI Lic No. ${restaurant.fssai}`), bufAlign(0));

  // ── Footer ──
  parts.push(sepLine(cols), bufAlign(1), bufLine(
    layout.customFooter || (classic ? 'Thank You! Visit Again!' : 'Thank You Visit Us Again!!!'),
  ));
  const upiId = restaurant?.paymentConfig?.upiId;
  if (layout.showUpiQr !== false && upiId) {
    // Scan-to-pay must ask for the amount printed above it, not the stored total.
    const amount = slipGrandTotal;
    const upiUri = `upi://pay?pa=${upiId}&pn=${encodeURIComponent(supplierName)}&am=${amount.toFixed(2)}&cu=INR`;
    // Label the QR with the amount, and print the UPI id underneath so a customer
    // whose camera will not focus can still pay by typing it.
    parts.push(bufLine(''), bufBold(true), bufLine(`SCAN TO PAY ${sym}${amount.toFixed(2)}`), bufBold(false));
    parts.push(bufQr(upiUri));
    for (const l of wrapText(`UPI: ${upiId}`, cols)) parts.push(bufLine(l));
  }
  parts.push(bufAlign(0), bufLine(''));
  return Buffer.concat(parts);
}

/** Order / bill receipt — the shared CHADHA'S layout for a single order. */
/**
 * Flash POS token slip — the counter-facing receipt for an UNPAID ("continue")
 * counter order. Big token number so it can be called across a room, the round's
 * items, the running total, and a PAY AT COUNTER footer. The real bill prints at
 * settle; a direct-pay punch prints its full bill instead of this.
 *
 * @param {object} order
 * @param {object} restaurant
 * @param {object} [opts]
 * @param {Array}  [opts.items]  Print only this round's lines (defaults to the whole order)
 */
export function buildEscPosTokenSlip(order, restaurant, opts = {}) {
  const o = order?.toObject?.() ?? order;
  // Was never declared here, so every call threw "cols is not defined" the moment
  // it reached the first sepLine — the slip has never printed. Same expression the
  // other three builders in this file use.
  const cols = receiptCols(restaurant);
  const lines = opts.items?.length
    ? opts.items
    : (o.items || []).filter((i) => i?.billAdjustment?.voided !== true);

  const parts = [];
  parts.push(bufInit());

  parts.push(bufAlign(1));
  parts.push(bufBold(true));
  parts.push(bufDoubleHeight(true));
  parts.push(bufLine(`TOKEN #${o.tokenNumber ?? o.orderNumber ?? ''}`));
  parts.push(bufDoubleHeight(false));
  parts.push(bufLine(restaurant?.name || 'Restaurant'));
  parts.push(bufBold(false));
  parts.push(bufAlign(0));
  parts.push(sepLine(cols));

  for (const it of lines) {
    const label = `${it.quantity} x ${it.name}${printableVariant(it) ? ` (${printableVariant(it)})` : ''}`;
    for (const row of wrapText(label, cols)) parts.push(bufLine(row));
    for (const m of it.selectedModifiers || []) {
      if (m?.label) parts.push(bufLine(`   + ${m.label}`));
    }
    if (it.instructions) {
      for (const row of wrapText(`   * ${it.instructions}`, cols)) parts.push(bufLine(row));
    }
  }

  parts.push(sepLine(cols));
  // `cols` belongs to rowLine — it was inside Number(), where it did nothing and
  // left this row right-aligned to 32 columns on 80mm paper.
  parts.push(rowLine('Running total', String(Math.round(Number(o.total) || 0)), cols));
  parts.push(bufLine(''));
  parts.push(bufAlign(1));
  parts.push(bufBold(true));
  parts.push(bufLine('PAY AT COUNTER'));
  parts.push(bufBold(false));
  parts.push(bufAlign(0));

  return Buffer.concat([...parts, bufCut()]);
}

/**
 * Queue a token slip for the bill printer. Silent no-op when the store has no
 * printer configured — never throws into a punch or a round.
 */
export async function printTokenSlip(order, restaurant, opts = {}) {
  const settings = restaurant?.settings || {};
  if (!settings.printerType || settings.printerType === 'none') {
    return { printed: false, reason: 'no_printer' };
  }

  let buffer;
  try {
    buffer = buildEscPosTokenSlip(order, restaurant, opts);
  } catch (err) {
    console.error('[token-slip] build failed:', err.message);
    return { printed: false, reason: 'build_failed' };
  }

  try {
    // The bill follows the hall or counter the order came from. Falls back to the
    // single global `bill` printer whenever the outlet has no areas configured.
    const { billKey } = areaPrintersFor(order, restaurant);
    await queuePrintJob(restaurant._id || restaurant.id, buffer, {
      type: 'bill',
      printerKey: billKey,
      label: `Token slip #${order.tokenNumber ?? order.orderNumber ?? order._id}`,
    });
    return { printed: true };
  } catch (err) {
    console.error('[token-slip] print failed:', err.message);
    return { printed: false, reason: 'print_failed' };
  }
}

/**
 * Calibration slip — how an owner discovers their paper width without knowing
 * any specs. Prints a 48-character numbered ruler: it fits one line on 80mm and
 * wraps onto a second line on 58mm. Auto-detection is unreliable on Bluetooth
 * thermal printers, so this is the honest substitute.
 */
export function buildEscPosCalibration(restaurant) {
  const cols = receiptCols(restaurant);
  const ruler = '123456789012345678901234567890123456789012345678'; // 48 chars
  return Buffer.concat([
    bufInit(),
    bufAlign(1), bufBold(true), bufLine('PAPER WIDTH CHECK'), bufBold(false), bufAlign(0),
    bufLine(''),
    bufLine('Ruler below is 48 characters:'),
    bufLine(ruler),
    bufLine(''),
    bufLine('One line  -> 3 inch (80mm)'),
    bufLine('Two lines -> 2 inch (58mm)'),
    bufLine(''),
    sepLine(cols),
    bufLine(`Currently set to: ${restaurant?.settings?.paperWidth === 80 ? '3 inch (80mm)' : '2 inch (58mm)'}`),
    bufLine(`Printing at ${cols} characters per line.`),
    sepLine(cols),
    bufCut(),
  ]);
}

/**
 * The slip sent to a printer when staff stop rerouting its tickets elsewhere
 * (failed-print alerts): proof it prints again, with no order content a busy
 * kitchen could mistake for a ticket.
 */
/**
 * The slip the kitchen gets when a seating moves to another table.
 *
 * Without it the kitchen plates for a table nobody is sitting at any more. The
 * dishes are on it deliberately: the line cook is not looking up an order
 * number mid-service, they are looking for "whose pasta is this" — La Tinns
 * asked for the items on it for exactly that reason (2026-11-13).
 *
 * It is NOT a KOT. Nothing here should be cooked again, so it says MOVED and
 * carries no quantities to prepare — only what is already in hand and where it
 * now has to go.
 *
 * @param {{ from: string|number, to: string|number, items: {name: string, quantity: number}[] }} move
 * @param {object} restaurant
 * @param {Date} [at]
 */
export function buildEscPosTableTransfer(move, restaurant, at = new Date()) {
  const cols = receiptCols(restaurant);
  let when;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric', minute: '2-digit', hour12: true, timeZone: restaurant?.settings?.timezone || 'Asia/Kolkata',
    }).formatToParts(at);
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    when = `${get('hour')}:${get('minute')} ${get('dayPeriod').toUpperCase()}`.replace(/[^\x20-\x7E]/g, '');
  } catch {
    when = `${at.toISOString().slice(11, 16)} UTC`;
  }
  const parts = [
    bufInit(),
    bufAlign(1), bufBold(true), bufDoubleHeight(true),
    bufLine('TABLE MOVED'),
    bufDoubleHeight(false), bufBold(false), bufAlign(0),
    sepLine(cols),
    bufBold(true), bufDoubleHeight(true),
    bufLine(`FROM ${move?.from ?? '?'}  TO ${move?.to ?? '?'}`),
    bufDoubleHeight(false), bufBold(false),
    sepLine(cols),
  ];
  const items = (move?.items || []).filter((i) => i && i.name);
  if (items.length === 0) {
    // A seating can move before anything is ordered. Say so plainly rather than
    // print a slip that looks like the items were lost.
    parts.push(bufLine('No dishes on this table yet.'));
  } else {
    parts.push(bufLine('Already ordered - do NOT cook again:'));
    for (const it of items) {
      const label = `${Number(it.quantity) || 1} x ${it.name}${printableVariant(it) ? ` (${printableVariant(it)})` : ''}`;
      for (const row of wrapText(label, cols)) parts.push(bufLine(row));
    }
  }
  parts.push(sepLine(cols), bufLine(when), bufCut());
  return Buffer.concat(parts);
}

export function buildEscPosRerouteStopped(restaurant, printerKey, at = new Date()) {
  const cols = receiptCols(restaurant);
  // Built from parts, not a locale string: some ICU builds put U+202F before
  // am/pm, and no non-ASCII byte may reach the printer.
  let when;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric', minute: '2-digit', hour12: true, timeZone: restaurant?.settings?.timezone || 'Asia/Kolkata',
    }).formatToParts(at);
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    when = `${get('hour')}:${get('minute')} ${get('dayPeriod').toUpperCase()}`.replace(/[^\x20-\x7E]/g, '');
  } catch {
    when = `${at.toISOString().slice(11, 16)} UTC`;
  }
  return Buffer.concat([
    bufInit(),
    bufAlign(1), bufBold(true), bufLine('REROUTING STOPPED'), bufBold(false), bufAlign(0),
    bufLine(''),
    bufLine(`${printerName(printerKey)} (${printerKey}) is back in use`),
    bufLine(`New tickets print here again from ${when}.`),
    sepLine(cols),
    bufCut(),
  ]);
}

export function buildEscPosOrderReceipt(order, restaurant) {
  return Buffer.concat([bufInit(), escPosOrderBody(order, restaurant), bufCut()]);
}

/**
 * Bill receipt — same shared CHADHA'S layout. Pass opts.sessionOrders for a
 * dine-in table so the slip bills every round, not just the one it was fired from.
 */
export function buildEscPosBillReceipt(order, restaurant, opts = {}) {
  return Buffer.concat([bufInit(), escPosOrderBody(order, restaurant, opts), bufCut()]);
}

/**
 * Session/table tax invoice for thermal printers — aligns with generateInvoicePdf line items and totals.
 */
export function buildEscPosSessionInvoice({
  restaurant,
  table,
  orders,
  gstBreakdown,
  invoiceNumber,
  paymentInfo,
  billSummary = null,
}) {
  const sym = currencyLabel(restaurant);
  const layout = restaurant?.settings?.billLayout || {};
  const cols = receiptCols(restaurant);
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const supplierName = layout.businessName || restaurant?.legalName || restaurant?.name || 'Restaurant';
  const first = orders?.[0] || {};
  /**
   * This is the bill a diner is actually handed — settling a table calls this,
   * not escPosOrderBody. It carried its OWN copy of the layout logic and never
   * got the 'classic' pass that function did, so a settled bill kept printing
   * the old layout even after the owner's reference was matched everywhere
   * else. Mirrors escPosOrderBody's branches; see billTemplateClassic.test.js
   * for the reference this must keep matching.
   */
  const classic = layout.template === 'classic';
  const money = classic
    ? (n) => Number(n || 0).toFixed(2)
    : (n) => `${sym}${Number(n || 0).toFixed(2)}`;

  const parts = [bufInit()];

  // ── Header (centered) ──
  parts.push(...logoParts(restaurant, layout));
  parts.push(bufAlign(1), bufBold(true), bufDoubleHeight(true), bufLine(supplierName), bufDoubleHeight(false), bufBold(false));
  const address = layout.addressLine
    || [restaurant?.address, restaurant?.addressLine2, [restaurant?.city, restaurant?.state, restaurant?.pincode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  if (address) for (const l of wrapText(address, cols)) parts.push(bufLine(l));
  if (restaurant?.owner?.phone) parts.push(bufLine(`Mob No: ${restaurant.owner.phone}`));
  if (layout.showGSTIN !== false && restaurant?.gstin) {
    parts.push(bufLine(classic ? `GST NO : ${restaurant.gstin}` : `GST No. ${restaurant.gstin}`));
  }

  // ── Bill meta (left) ──
  parts.push(bufAlign(0), sepLine(cols));
  const now = billMoment(paymentInfo, new Date());
  const checkNo = first.checkNumber || first.orderNumber || invoiceNumber;
  const dateOnly = now.toLocaleDateString('en-IN', { timeZone: tz, day: '2-digit', month: '2-digit', year: '2-digit' });

  if (classic) {
    // Captain who punched this order, printed FIRST in the meta block — see
    // escPosOrderBody's identical comment. Additive; the Cashier/Bill No. row
    // below is untouched.
    if (first.billedByName) {
      parts.push(bufBold(true), bufLine(`Captain: ${first.billedByName}`), bufBold(false));
    }
    // Same two-column layout as escPosOrderBody's classic branch — see that
    // function's comment for why each piece is shaped this way.
    if (layout.showCustomerInfo !== false) {
      parts.push(bufLine(`Name: ${first.customerName || ''}`.trimEnd()), sepLine(cols));
    }
    const titled = orderTypeLabel(first).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    // table.label (e.g. "P-1") wins over the raw spot number — see Order.tableLabel.
    const seat = table?.label || table?.tableNumber;
    const seatLabel = seat != null ? `${titled}: ${seat}` : titled;
    parts.push(rowLineBoldRight(`Date: ${dateOnly}`, seatLabel, cols));
    parts.push(bufLine(now.toLocaleTimeString('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false })));
    // billedByName is the staff who PUNCHED the order (Order.billedByName,
    // snapshotted at creation) — not necessarily who's settling it now. Prints
    // blank for an order created before this field existed, or from the
    // unauthenticated diner endpoint. The label still prints either way, so
    // the column stays aligned rather than vanishing.
    parts.push(rowLine(`Cashier: ${first.billedByName || ''}`.trimEnd(), `Bill No.: ${first.tokenNumber ?? checkNo}`, cols));
  } else {
    if (layout.showCustomerInfo !== false && first.customerName) {
      parts.push(bufLine(`Name: ${first.customerName}`), sepLine(cols));
    }
    // Labelled BILL NO / TABLE NO / DATE, the same block the single-order receipt
    // prints.
    parts.push(bufBold(true), bufLine(
      first.tokenNumber != null ? `BILL NO: ${checkNo} / Token: ${first.tokenNumber}` : `BILL NO: ${checkNo}`
    ), bufBold(false));
    if (table?.label || table?.tableNumber != null) parts.push(bufLine(`TABLE NO: ${table?.label || table?.tableNumber}`));
    parts.push(rowLine(
      `DATE: ${now.toLocaleString('en-IN', {
        timeZone: tz, day: '2-digit', month: '2-digit', year: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
      }).replace(/\//g, '-').replace(', ', ' ')}`,
      orderTypeLabel(first),
      cols,
    ));
  }

  // ── Items ──
  parts.push(sepLine(cols), bufBold(true));
  parts.push(usesWideItemTable(cols) ? itemHeaderRow(cols) : rowLine('Item', 'Qty Rate    Amt', cols));
  parts.push(bufBold(false), sepLine(cols));
  let itemsRunningTotal = 0;
  let totalQty = 0;
  // One line per dish across every round, not one per punch — see mergeBillLines.
  const invoiceItems = mergeBillLines((orders || []).flatMap((o) => o?.items || []));
  for (const item of invoiceItems) {
    if (isItemVoided(item)) continue;
    const qty = item.quantity || 0;
    const rate = Number(item.price) || 0;
    const amount = qty * rate;
    itemsRunningTotal += amount;
    totalQty += qty;
    const invoiceVariant = printableVariant(item);
    const itemDisplayName = invoiceVariant
      ? `${item.name || 'Item'} (${invoiceVariant})`
      : item.name || 'Item';
    parts.push(...itemRows(itemDisplayName, qty, rate, amount, cols, money));
    const mods = (item.selectedModifiers || []).map((m) => m.label).filter(Boolean);
    if (mods.length) for (const l of wrapText(mods.join(', '), cols - 2)) parts.push(bufLine(`  ${l}`));
    if (item.instructions) for (const l of wrapText(`Note: ${item.instructions}`, cols - 2)) parts.push(bufLine(`  ${l}`));
  }

  parts.push(sepLine(cols));
  // Recap line — same as the punch slip, so staff reconcile both the same way.
  const lineCount = invoiceItems.filter((it) => !isItemVoided(it)).length;
  parts.push(bufLine(`ITEMS: ${lineCount}  QTY: ${totalQty}  AMT: ${itemsRunningTotal.toFixed(2)}`));
  parts.push(sepLine(cols));
  const subtotalShown = billSummary
    ? billSummary.rawSubtotal
    : gstBreakdown?.taxableValue ?? itemsRunningTotal;
  parts.push(rowLine(`Total Qty: ${totalQty}`, `Sub Total ${money(subtotalShown)}`, cols));

  if (billSummary && !billSummary.replacedOfferApplied && billSummary.offerDiscountTotal > 0) {
    parts.push(rowLine('Offer discount', `-${money(billSummary.offerDiscountTotal)}`, cols));
  }
  if (billSummary && billSummary.manualDiscountAmount > 0) {
    parts.push(rowLine(billSummary.manualDiscountLabel || 'Discount', `-${money(billSummary.manualDiscountAmount)}`, cols));
  }
  if (billSummary && layout.showCharges !== false && Array.isArray(billSummary.charges)) {
    for (const ch of billSummary.charges) parts.push(rowLine(ch.name, money(ch.amount), cols));
  }

  // Only show tax lines when GST is actually applied. When GST is off/removed
  // (rate 0), the bill prints directly — no CGST/SGST @ 0% zero lines.
  const hasGst = (gstBreakdown?.totalTax ?? 0) > 0
    || (gstBreakdown?.cgstPercent ?? 0) > 0
    || (gstBreakdown?.sgstPercent ?? 0) > 0;
  if (hasGst) {
    // "CGST@2.5 2.5%" on classic — see escPosOrderBody's taxLabel comment.
    const taxLabel = (head, pct) => (classic ? `${head}@${pct.toFixed(1).replace(/\.0$/, '')} ${pct.toFixed(1)}%` : `${head} ${pct.toFixed(1)}%`);
    parts.push(rowLine(taxLabel('CGST', gstBreakdown.cgstPercent ?? 0), money(gstBreakdown.cgstAmount ?? 0), cols));
    parts.push(rowLine(taxLabel('SGST', gstBreakdown.sgstPercent ?? 0), money(gstBreakdown.sgstAmount ?? 0), cols));
  }

  if (layout.showRoundOff !== false && billSummary?.roundOff) {
    // Signed on classic — "+0.24" reads as a direction, not another charge.
    const ro = classic
      ? `${billSummary.roundOff > 0 ? '+' : '-'}${Math.abs(billSummary.roundOff).toFixed(2)}`
      : money(billSummary.roundOff);
    parts.push(rowLine('Round off', ro, cols));
  }

  const grandTotal = gstBreakdown?.grandTotal ?? 0;
  parts.push(
    sepLine(cols), bufBold(true), bufDoubleHeight(true),
    classic
      // "Rs. 1087.00" with a space — a real rupee glyph cannot survive bufLine,
      // which replaces every non-ASCII byte with '?'. Same call in escPosOrderBody.
      ? rowLine('Grand Total', `${sym} ${Number(grandTotal || 0).toFixed(2)}`, cols)
      : rowLine('GRAND TOTAL', money(grandTotal), cols),
    bufDoubleHeight(false), bufBold(false),
  );

  if (paymentInfo) {
    const methodLabel = {
      cash: 'Cash', razorpay: 'Online (Razorpay)', cashfree: 'Online (Cashfree)',
      phonepe: 'PhonePe', paytm: 'Paytm', manual: 'Manual', upi: 'UPI', card: 'Card', online: 'Online',
    };
    const split = Array.isArray(paymentInfo.split) ? paymentInfo.split.filter((r) => r && Number(r.amount) > 0) : [];
    if (split.length > 0) {
      for (const row of split) {
        parts.push(rowLine(`Paid via ${methodLabel[row.method] || row.method || 'Pay'}`, money(row.amount), cols));
      }
    } else if (paymentInfo.status === 'paid') {
      parts.push(bufLine(`Paid via ${methodLabel[paymentInfo.method] || paymentInfo.method || '-'}`));
    }
  }

  // Legally required on an Indian food bill; printed only when the outlet has
  // actually supplied one, at the BOTTOM above the footer — see escPosOrderBody's
  // identical comment for the reference this matches.
  if (restaurant?.fssai) parts.push(bufAlign(1), bufLine(`FSSAI Lic No. ${restaurant.fssai}`), bufAlign(0));

  // ── Footer ──
  parts.push(sepLine(cols), bufAlign(1));
  parts.push(bufLine(layout.customFooter || (classic ? 'Thank You! Visit Again!' : 'Thank You Visit Us Again!!!')));

  // UPI QR (billLayout-gated) — scannable QR, centered.
  const upiId = restaurant?.paymentConfig?.upiId;
  if (layout.showUpiQr !== false && upiId) {
    const amount = Number(grandTotal);
    const upiUri = `upi://pay?pa=${upiId}&pn=${encodeURIComponent(supplierName)}&am=${amount.toFixed(2)}&cu=INR`;
    // Amount above the QR, UPI id below it — a customer whose camera will not
    // focus can still pay by typing the id, and knows what they are paying.
    parts.push(bufLine(''), bufBold(true), bufLine(`SCAN TO PAY ${sym}${amount.toFixed(2)}`), bufBold(false));
    parts.push(bufQr(upiUri));
    for (const l of wrapText(`UPI: ${upiId}`, cols)) parts.push(bufLine(l));
  }

  parts.push(bufLine(''));
  return Buffer.concat([...parts, bufCut()]);
}

/**
 * Send raw bytes to thermal printer (RAW TCP / port 9100).
 */
export function sendEscPosToLan(host, port, buffer) {
  const p = Number(port) || 9100;
  const h = String(host || '').trim();
  if (!h) return Promise.reject(new Error('LAN printer IP not configured'));
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: h, port: p }, () => {
      socket.write(buffer, (err) => {
        if (err) {
          socket.destroy();
          reject(err);
          return;
        }
        socket.end();
      });
    });
    const t = setTimeout(() => {
      socket.destroy();
      reject(new Error('LAN printer connection timed out'));
    }, 12000);
    socket.on('error', (err) => {
      clearTimeout(t);
      reject(err);
    });
    socket.on('close', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

// ── Print job queue (relay mode) ────────────────────────────────────

/**
 * Queue a print job for the relay agent to pick up.
 * Also emits `print:job` over Socket.IO to the restaurant room so a connected
 * print-agent (browser or Electron) can pick it up immediately without polling.
 * @param {string} restaurantId
 * @param {Buffer} buffer ESC/POS or PDF bytes
 * @param {object} opts { type: 'receipt'|'kot'|'invoice', printerKey: string, label: string, skipRedirect?: boolean }
 */
export async function queuePrintJob(restaurantId, buffer, opts = {}) {
  // Printer reroute (failed-print alerts, owner-approved 2026-09-19): while
  // flags.printFailureAlerts is on and staff have redirected this key to a
  // working printer, the job is created for that printer and remembers the key
  // it was for. Otherwise — flag off, no redirect, expired, or the lookup
  // failed — the job is exactly what it was before. Cached per restaurant
  // (30 s), so this is not a DB read per job. `skipRedirect` is for an explicit
  // choice of printer that must not be redirected (reroute, the stop-test slip).
  const requestedKey = opts.printerKey || 'bill';
  const route = opts.skipRedirect
    ? { printerKey: requestedKey }
    : await resolvePrinterRedirect(restaurantId, requestedKey);
  const job = await PrintJob.create({
    restaurantId,
    type: opts.type || 'receipt',
    printerKey: route.printerKey,
    // A redirected ticket says so on paper (bold "REROUTED FROM ..." on top).
    // Every other job's payload is the caller's bytes, untouched.
    payload: (route.redirectedFrom ? withRerouteHeader(buffer, route.redirectedFrom) : buffer).toString('base64'),
    label: opts.label || 'Print job',
    ...(route.redirectedFrom ? { redirectedFrom: route.redirectedFrom } : {}),
  });
  if (_io && restaurantId) {
    // Agents only. `payload` is the whole bill as ESC/POS base64 — line items,
    // totals, GST, customer details. Broadcast to the shared restaurant room it
    // reached every socket in the outlet, including a kitchen screen that the
    // HTTP layer deliberately refuses `/orders/:id/receipt-escpos`.
    //
    // Narrowed again to the agents that actually own this printerKey. Sending to
    // every agent meant one without the key fail-acked in microseconds while the
    // owner was still opening a socket to the printer — and the ack handler marks
    // a job failed on the first ack from anyone, so the wrong machine won.
    const payload = {
      jobId: job._id.toString(),
      printerKey: job.printerKey,
      payload: job.payload,
      label: job.label || opts.label || 'Print job',
      type: job.type,
    };
    const keyRoom = agentKeyRoom(restaurantId, job.printerKey);
    // Exactly ONE agent may be handed a job.
    //
    // Several copies of the agent app on the same counter PC all authenticate with
    // the same token and all join this room, so a room-wide emit gives the same
    // ticket to every one of them and that many slips come out of the printer. The
    // database cannot catch it: the ack is a conditional update on status
    // 'pending', so the first ack wins and the rest are silent no-ops — the job
    // still reads status 'printed', attempts 1, looking perfectly normal. Live on
    // Jalaram: five agent instances, every KOT and every bill printed five times,
    // with nothing in the job record to show for it.
    //
    // Addressing one socket makes the duplicate structurally impossible, rather
    // than relying on the counter PC only ever running one copy.
    const pickAgent = async (room) => {
      const sockets = await _io.in(room).fetchSockets();
      if (!sockets.length) return null;
      // Newest connection wins — if older sockets are zombies from a crashed
      // instance, the one that just handshook is likeliest to still be alive.
      return sockets.reduce((a, b) => ((b.handshake?.issued || 0) > (a.handshake?.issued || 0) ? b : a));
    };
    try {
      // Falls back to any agent when nobody claims the key: it prints on its
      // default printer, which beats the ticket expiring unprinted in an hour.
      const target = (await pickAgent(keyRoom)) || (await pickAgent(agentRoom(restaurantId)));
      if (target) {
        _io.to(target.id).emit('print:job', payload);
      } else {
        // No agent connected at all. The job stays pending and is replayed by the
        // print-agent connect handler in the socket layer when one next appears.
        console.warn(`[printer] no print agent connected for ${job.printerKey}; job ${job._id} left pending`);
        // Failed-print alerts: tell staff the ticket is WAITING (it still prints
        // if an agent reconnects within the pending window). Not awaited, never
        // throws, and a no-op unless flags.printFailureAlerts is on.
        notifyPrintFailed(_io, restaurantId, job, { reason: 'no_agent', error: 'No print agent connected' });
      }
    } catch (err) {
      // Adapter hiccup (Redis in cluster mode) — a print must not depend on it.
      // Broadcasting risks a duplicate, which still beats a ticket that never prints.
      console.error('[printer] agent lookup failed, broadcasting:', err.message);
      _io.to(keyRoom).emit('print:job', payload);
    }
  }
  console.log(`[printer] Queued ${job.type} print job ${job._id} (printerKey=${job.printerKey})`);
  return job;
}

/**
 * Send ESC/POS to printer — direct TCP (dev escape) or relay queue (default).
 * PRINT_MODE=direct + host: raw TCP to LAN printer (no DB, no socket).
 * All other cases: delegate to queuePrintJob (persists + emits print:job).
 */
export async function sendToPrinter(restaurantId, host, port, buffer, label, opts = {}) {
  const rid = restaurantId?.toString?.() ?? restaurantId;
  const type = opts.type || 'receipt';
  const printerKey = opts.printerKey || (type === 'kot' ? 'kot' : 'bill');

  if (getPrintMode() === 'direct' && host) {
    return sendEscPosToLan(host, port, buffer);
  }

  return queuePrintJob(rid, buffer, { type, printerKey, label });
}

/**
 * Auto-print on new order. Queues a PrintJob (printerKey='bill') for any
 * configured printer type; skips only when printerType === 'none'.
 * @param {object} order
 * @param {object|string} restaurantOrName lean restaurant (name + settings) or legacy string name only
 */
export async function printOrderReceipt(order, restaurantOrName) {
  if (order?.dataOrigin?.kind && order.dataOrigin.kind !== 'native') return null;
  let restaurant = restaurantOrName;
  if (typeof restaurantOrName === 'string') {
    restaurant = { name: restaurantOrName, settings: {} };
  }
  const settings = restaurant?.settings || {};
  if (settings.printerType === 'none') {
    return;
  }
  try {
    const buf = buildEscPosOrderReceipt(order, restaurant);
    const restaurantId = restaurant._id || restaurant.id;
    const label = `Bill #${order?.orderNumber || order?._id}`;
    // The bill follows the hall or counter the order came from. Falls back to the
    // single global `bill` printer whenever the outlet has no areas configured.
    const { billKey } = areaPrintersFor(order, restaurant);
    await queuePrintJob(restaurantId, buf, { type: 'receipt', printerKey: billKey, label });
    console.log(`[printer] Queued bill print for ${label}`);
  } catch (err) {
    console.error('[printer] queue receipt failed:', err.message);
  }
}
