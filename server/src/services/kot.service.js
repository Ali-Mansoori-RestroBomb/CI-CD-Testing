import { bufDoubleHeight, bufInverse } from './printer.service.js';

const ESC = '\x1B';
const GS = '\x1D';

function bufInit() { return Buffer.from(`${ESC}@`, 'binary'); }
function bufAlign(n) { return Buffer.from(`${ESC}a${String.fromCharCode(n)}`, 'binary'); }
function bufBold(on) { return Buffer.from(`${ESC}E${on ? '\x01' : '\x00'}`, 'binary'); }
function bufLine(text) {
  const s = String(text ?? '').replace(/[^\x20-\x7E\n\r₹]/g, '?');
  return Buffer.from(`${s}\n`, 'utf8');
}
function bufCut() { return Buffer.from(`${GS}V\x00`, 'binary'); }

function channelLabel(order) {
  if (order.source === 'swiggy') return 'SWIGGY';
  if (order.source === 'zomato') return 'ZOMATO';
  if (order.tableType === 'room') return 'ROOM SERVICE';
  if (order.orderType === 'delivery') return 'DELIVERY';
  if (order.orderType === 'counter') return 'COUNTER';
  return 'DINE-IN';
}

function snapshotFromOrderItems(orderItems) {
  return (orderItems || []).map((it) => ({
    name: it.name,
    quantity: it.quantity,
    variantLabel: it.variantLabel,
    modifiers: (it.selectedModifiers || []).map((m) => m.label).filter(Boolean),
    specialInstructions: it.specialInstructions,
    stationName: it.stationName,
  }));
}

/**
 * Build ESC/POS bytes for a Kitchen Order Ticket (KOT).
 *
 * @param {object} order  Mongoose doc or plain object (orderNumber, items[], tableNumber, tokenNumber, etc.)
 * @param {object} restaurant  Lean or doc with name, settings
 * @param {object} opts  { sequence: number, isReprint?: boolean, items?: ItemSnapshot[] }
 *                       If `items` is provided (reprint), use that snapshot.
 *                       Otherwise, snapshot from order.items.
 * @returns {Buffer}  ESC/POS bytes ready for sendToPrinter()
 */
export function buildEscPosKOT(order, restaurant, opts = {}) {
  const o = order?.toObject?.() ?? order;
  const items = opts.items?.length ? opts.items : snapshotFromOrderItems(o.items);
  const restaurantName = restaurant?.name || 'Restaurant';

  const parts = [];
  parts.push(bufInit());

  // Header — centred
  parts.push(bufAlign(1));
  parts.push(bufBold(true));
  parts.push(bufLine('** KOT **'));
  if (opts.isReprint) {
    parts.push(bufLine(`REPRINT #${opts.sequence}`));
  }
  parts.push(bufBold(false));
  parts.push(bufLine(restaurantName));
  parts.push(bufAlign(0));
  parts.push(bufLine('================================'));

  // Order metadata — render time in the restaurant's timezone (defaults to Asia/Kolkata).
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const created = new Date(o.createdAt || Date.now());
  const timeParts = new Intl.DateTimeFormat('en-IN', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz,
  }).formatToParts(created);
  const hh = timeParts.find((p) => p.type === 'hour')?.value ?? '00';
  const mm = timeParts.find((p) => p.type === 'minute')?.value ?? '00';
  parts.push(bufLine(`${o.orderNumber || ''}          ${hh}:${mm}`));
  const meta = [];
  if (o.tableNumber != null) meta.push(`Table ${o.tableNumber}`);
  if (o.tokenNumber != null) meta.push(`Token #${o.tokenNumber}`);
  if (meta.length) parts.push(bufLine(meta.join('    ')));

  parts.push(bufLine(channelLabel(o)));

  if (o.staffName) parts.push(bufLine(`Server: ${o.staffName}`));

  parts.push(bufLine('--------------------------------'));

  // Items
  let totalCount = 0;
  for (const it of items) {
    totalCount += Number(it.quantity || 0);
    // Reserve space for `{qty}x ` prefix and the station tag so the line fits 32-col paper (58mm).
    const tag = it.stationName ? `  [${it.stationName.toUpperCase()}]` : '';
    const prefix = `${it.quantity}x `;
    const nameMax = Math.max(8, 32 - prefix.length - tag.length);
    parts.push(bufDoubleHeight(true));
    const line = `${prefix}${String(it.name || '').slice(0, nameMax)}`;
    parts.push(bufLine(line + tag));
    parts.push(bufDoubleHeight(false));

    if (it.variantLabel) {
      parts.push(bufLine(`    ${it.variantLabel}`));
    }
    if (Array.isArray(it.modifiers) && it.modifiers.length) {
      parts.push(bufLine(`    + ${it.modifiers.join(', ').slice(0, 44)}`));
    }
    if (it.specialInstructions) {
      const note = String(it.specialInstructions).trim().toUpperCase();
      parts.push(bufInverse(true));
      parts.push(bufLine(`    >> ${note} <<`));
      parts.push(bufInverse(false));
    }
    parts.push(bufLine(''));
  }

  parts.push(bufLine('--------------------------------'));
  parts.push(bufLine(`Total items: ${totalCount}`));
  parts.push(bufLine('================================'));
  parts.push(bufLine(''));
  parts.push(bufCut());

  return Buffer.concat(parts);
}

/**
 * Demo KOT used by the "Test print" button in Settings.
 * @param {object} restaurant  Lean or doc with name, settings
 * @returns {Buffer}  ESC/POS bytes ready for sendToPrinter()
 */
export function buildEscPosKOTSample(restaurant) {
  const fakeOrder = {
    orderNumber: 'TEST-0001',
    createdAt: new Date(),
    tableNumber: 1,
    tokenNumber: 99,
    orderType: 'dine_in',
    items: [
      { name: 'Test Item One', quantity: 2, stationName: 'Tandoor', specialInstructions: 'less spicy' },
      { name: 'Test Item Two', quantity: 1, stationName: 'Bar' },
    ],
  };
  return buildEscPosKOT(fakeOrder, restaurant, { sequence: 1, isReprint: false });
}
