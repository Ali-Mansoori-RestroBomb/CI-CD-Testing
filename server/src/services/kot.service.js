import { bufDoubleHeight, bufInverse, queuePrintJob, receiptCols , printableVariant } from './printer.service.js';
import MenuItem from '../models/MenuItem.js';
import { splitKotByPrinter, applyKotCopies } from '../utils/kotRouting.js';
import { areaPrintersFor } from '../utils/areaPrinters.js';
import Order from '../models/Order.js';

const ESC = '\x1B';
const GS = '\x1D';

function bufInit() { return Buffer.from(`${ESC}@`, 'binary'); }
function bufAlign(n) { return Buffer.from(`${ESC}a${String.fromCharCode(n)}`, 'binary'); }
function bufBold(on) { return Buffer.from(`${ESC}E${on ? '\x01' : '\x00'}`, 'binary'); }
function bufLine(text) {
  const s = String(text ?? '').replace(/[^\x20-\x7E\n\r]/g, '?');
  return Buffer.from(`${s}\n`, 'utf8');
}
// Feed clear of the cutter before the full cut — the head sits ~2-3cm above the blade,
// so cutting immediately (GS V 0) chops off the last line(s).
function bufCut() { return Buffer.from(`\n\n\n\n\n${GS}V\x00`, 'binary'); }

function channelLabel(order) {
  if (order.source === 'swiggy') return 'SWIGGY';
  if (order.source === 'zomato') return 'ZOMATO';
  if (order.tableType === 'room') return 'ROOM SERVICE';
  // Takeaway is a counter order the customer carries out. Sits below the aggregator and
  // room checks — those tell the kitchen more — and above orderType, which only ever
  // says COUNTER here. Mirrors orderTypeLabel() in printer.service.js, which the bill uses.
  if (order.isTakeaway) return 'TAKEAWAY';
  if (order.orderType === 'delivery') return 'DELIVERY';
  if (order.orderType === 'counter') return 'COUNTER';
  return 'DINE-IN';
}

function snapshotFromOrderItems(orderItems) {
  return (orderItems || []).map((it) => ({
    name: it.name,
    quantity: it.quantity,
    variantLabel: it.variantLabel,
    // The KEY has to travel with the label: printableVariant decides by key, and
    // a snapshot that carries only the label makes "AC" indistinguishable from a
    // real size called "AC" by the time the ticket is built. Dropping it here is
    // what kept the zone printing on every KOT after printableVariant landed.
    variantKey: it.variantKey,
    modifiers: (it.selectedModifiers || []).map((m) => m.label).filter(Boolean),
    // Per-item kitchen note is stored on OrderItem.instructions; keep the fallback for
    // pre-built snapshots that already carry `specialInstructions` (reprint replays).
    specialInstructions: it.instructions || it.specialInstructions,
    stationName: it.stationName,
    // Station routing (#30) resolves by named dish -> category -> stationName ->
    // courseOrder (see kotRouting.js stationForItem). All three of these already
    // live on the order line for every order punched since category was
    // snapshotted onto OrderItem — carry them straight through so the printed
    // ticket resolves exactly like the KDS does, with no re-query needed.
    menuItemId: it.menuItemId,
    category: it.category,
    courseOrder: it.courseOrder,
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
  const cols = receiptCols(restaurant);
  const o = order?.toObject?.() ?? order;
  const items = opts.items?.length ? opts.items : snapshotFromOrderItems(o.items);
  const restaurantName = restaurant?.name || 'Restaurant';
  /** "2x Roti" by default; "2." for an outlet whose house style asks for it. */
  const qtySep = restaurant?.settings?.kot?.qtyStyle === 'dot' ? '.' : 'x';

  const parts = [];
  parts.push(bufInit());

  // Header — centred
  parts.push(bufAlign(1));
  parts.push(bufBold(true));
  parts.push(bufLine(o.isTakeaway ? '** TAKEAWAY KOT **' : '** KOT **'));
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
  const checkNo = o.checkNumber || o.orderNumber || '';
  // ASCII hyphen, not a middle dot — bufLine strips anything outside \x20-\x7E to
  // "?" (thermal printers are single-byte codepages), so a "·" here has always
  // printed as "Token #42 ? Round 2", never the separator it looks like in the code.
  const roundSuffix = o.roundSeq && o.roundSeq > 1 ? ` - Round ${o.roundSeq}` : '';
  // The classic bill template already leads with the daily token ("Bill No.: 48")
  // instead of the internal ORD-XXXX id — see escPosOrderBody/buildEscPosSessionInvoice.
  // The KOT used to be the one surface still leading with ORD-XXXX; same gate, same rule,
  // so a captain reading the kitchen ticket and the bill sees the same number on both.
  const tokenLed = restaurant?.settings?.billLayout?.template === 'classic' && o.tokenNumber != null;
  const headerNo = tokenLed ? `Token #${o.tokenNumber}` : checkNo;
  parts.push(bufLine(`${headerNo}${roundSuffix}          ${hh}:${mm}`));
  const meta = [];
  // tableLabel (e.g. "P-1") wins over the raw spot number when the owner has
  // given the spot its own name — a captain reading the ticket keys off the
  // label printed on the table, not the internal tableNumber.
  if (o.tableLabel || o.tableNumber != null) meta.push(`Table ${o.tableLabel || o.tableNumber}`);
  // Not repeated when it already led the header above.
  if (!tokenLed && o.tokenNumber != null) meta.push(`Token #${o.tokenNumber}`);
  if (meta.length) parts.push(bufLine(meta.join('    ')));

  parts.push(bufLine(channelLabel(o)));

  // Was `o.staffName`, a field that has never existed on Order — this line has
  // silently never printed. billedByName is the captain who punched the order
  // (snapshotted at creation), the same field the classic bill's "Cashier:" line reads.
  if (o.billedByName) parts.push(bufLine(`Captain: ${o.billedByName}`));

  // A Flash token can be opened with a name/note ("blue shirt") instead of a real
  // customer name (TokenTabSheet.jsx's "Name or note" field, saved onto
  // order.customerName) — the kitchen had no way to see it. Truncated to the slip
  // width like every other free-text line on this ticket.
  if (o.customerName) {
    const label = 'For: ';
    const maxLen = Math.max(1, cols - label.length);
    parts.push(bufLine(`${label}${String(o.customerName).slice(0, maxLen)}`));
  }

  parts.push(bufLine('-'.repeat(cols)));

  // Items
  let totalCount = 0;
  for (const it of items) {
    totalCount += Number(it.quantity || 0);
    // Reserve space for the `{qty}x ` prefix and the station tag so the line fits
    // the paper. Item names are double-HEIGHT only (ESC ! 0x10), not double-width,
    // so the full column count is available.
    const tag = it.stationName ? `  [${it.stationName.toUpperCase()}]` : '';
    // Still the quantity, whichever punctuation the outlet uses — see
    // settings.kot.qtyStyle. A dot ticket repeats "1." down the page.
    const prefix = `${it.quantity}${qtySep} `;
    const nameMax = Math.max(8, cols - prefix.length - tag.length);
    parts.push(bufDoubleHeight(true));
    const line = `${prefix}${String(it.name || '').slice(0, nameMax)}`;
    parts.push(bufLine(line + tag));
    parts.push(bufDoubleHeight(false));

    // AC / non-AC is a PRICE ZONE, not something the kitchen cooks differently.
    // printableVariant drops it by key, so a real size labelled "AC" still shows.
    const kotVariant = printableVariant(it);
    if (kotVariant) {
      parts.push(bufLine(`    ${kotVariant}`));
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

  parts.push(bufLine('-'.repeat(cols)));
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

/**
 * Auto-fire (or manual reprint) a KOT for an order.
 *
 * @param {object} order Mongoose doc or lean object — must have ._id
 * @param {object} restaurant lean or doc with name, settings, _id
 * @param {object} opts
 *   - triggeredBy: 'auto-punch' | 'manual-reprint'
 *   - items?: ItemSnapshot[]   — provided on reprint to replay a frozen slip
 *   - sequence?: number        — explicit sequence (reprint of a specific past slip)
 *   - isReprint?: boolean      — defaults to (triggeredBy === 'manual-reprint')
 *
 * Returns { printed, sequence?, itemCount?, reason? }
 *
 * Side effects on success: pushes a new entry to Order.kotPrints[] and saves the order.
 * On failure: logs, no schema mutation, no throw — caller's flow is never blocked.
 */
export async function printOrderKOT(order, restaurant, opts = {}) {
  if (order?.dataOrigin?.kind && order.dataOrigin.kind !== 'native') return;
  const settings = restaurant?.settings || {};

  // Skip rules — silent no-op, never throw.
  if (settings.kot?.enabled === false && !opts.forceEnabled) {
    return { printed: false, reason: 'disabled' };
  }
  if (!settings.printerType || settings.printerType === 'none') {
    return { printed: false, reason: 'no_printer' };
  }

  const isReprint = opts.isReprint ?? (opts.triggeredBy === 'manual-reprint');
  const existing = Array.isArray(order.kotPrints) ? order.kotPrints : [];
  // NOTE: sequence is derived from in-memory kotPrints, not atomically from MongoDB.
  // In a single-process server this is safe — the only realistic concurrent path is
  // a duplicate webhook retry, which would also be deduped at the controller level.
  // If we ever go multi-process for prints, switch this to an aggregation-pipeline
  // $push with { $add: [{ $size: '$kotPrints' }, 1] }.
  const sequence = opts.sequence ?? (existing.length + 1);

  const restaurantId = restaurant._id || restaurant.id;
  const label = `KOT for ${order.orderNumber || order._id}${isReprint ? ' (reprint)' : ''}`;

  // ── Station-wise routing (#30) ────────────────────────────────────────────
  // Routes on the kitchen stations the owner already defines, so a station that
  // covers several courses (e.g. Main Course + Rice/Bread) clubs onto one ticket
  // with no extra mapping. A station may also claim whole categories or name
  // individual dishes; the snapshot now carries menuItemId/category/courseOrder
  // straight from the order line (snapshotFromOrderItems), so every order punched
  // since `category` was added to OrderItem resolves with no lookup at all.
  //
  // Gated on flags.kotStationRouting, OFF by default. Without it we ignore any
  // printerKey sitting on the stations and fall straight through to the single
  // kitchen ticket — a store that never asked for routing must print exactly what
  // it printed before, even if a station was mapped to a printer at some point.
  const stations = restaurant?.flags?.kotStationRouting ? (settings.kitchen?.stations || []) : [];
  // opts.onlyItems (reconcile: "print just what I added") named the item ids to
  // print, but nothing here ever read it — every reconcile ticket fell through
  // to the whole-order fallback below, voided lines included. The Paratha
  // Point, 2026-09-11: 2 of 3 items on a printed "Round 2" ticket had already
  // been voided before it printed. Scoped to the onlyItems path only — the
  // whole-order fallback (auto-punch, manual-reprint) is unchanged; a manual
  // reprint showing full order history, voided lines included, is a separate,
  // deliberate case this bug report never touched.
  let routedItems = opts.items?.length
    ? opts.items
    : opts.onlyItems?.length
    ? snapshotFromOrderItems(
        (order.items || []).filter(
          (it) => !it?.billAdjustment?.voided && opts.onlyItems.some((id) => String(id) === String(it._id))
        )
      )
    : snapshotFromOrderItems(order.items);
  const anyRouted = stations.some((st) => st?.printerKey);

  // Fallback ONLY for orders whose lines predate the `category` field — fills
  // whatever the snapshot is missing from the menu, never overwrites a value
  // the line already carries (a resnapshotted item is trusted as-is, even if
  // the dish has since been recategorised — reprints must not drift).
  const needsBackfill = anyRouted
    && routedItems.some((snap) => snap.category == null || snap.courseOrder == null);

  if (needsBackfill) {
    try {
      // Matched by the snapshot's OWN menuItemId, not by position against
      // order.items — a Flash POS round ticket snapshots only the round's
      // ADDED items (a subset of order.items), so index i on routedItems does
      // not line up with index i on order.items. Every snapshot line already
      // carries its own menuItemId (snapshotFromOrderItems), so there is a
      // direct key to join on.
      //
      // A snapshot persisted BEFORE menuItemId existed on the itemSnapshot
      // subschema carries none of it, so the id-based join above is a no-op
      // for every line on a reprint — the whole ticket would silently fall
      // back to the default printer. When the snapshot is the WHOLE order
      // (lengths match — never true for a round's subset, so this can't
      // misfire the way a blind positional join would), a line missing
      // menuItemId falls back to the live order line at the same position.
      const orderItems = Array.isArray(order.items) ? order.items : [];
      const positionalOk = routedItems.length === orderItems.length;
      const effectiveId = (snap, i) => snap.menuItemId ?? (positionalOk ? orderItems[i]?.menuItemId : undefined);

      const ids = routedItems.map((snap, i) => effectiveId(snap, i)).filter(Boolean);
      if (ids.length) {
        const menuItems = await MenuItem.find({ _id: { $in: ids } }).select('_id courseOrder category').lean();
        const byId = new Map(menuItems.map((m) => [String(m._id), m]));
        routedItems = routedItems.map((snap, i) => {
          const id = effectiveId(snap, i);
          const menuItem = id ? byId.get(String(id)) : null;
          if (!menuItem) return snap;
          return {
            ...snap,
            category: snap.category ?? menuItem.category,
            courseOrder: snap.courseOrder ?? menuItem.courseOrder,
          };
        });
      }
    } catch (err) {
      // A lookup failure must not stop the kitchen getting its ticket — fall
      // through, which routes everything to the default printer.
      console.error('[kot] course lookup failed, routing to default:', err.message);
    }
  }

  // Lines no station claimed follow the ordering area, so a hall counter receives
  // its own leftovers rather than everything landing on the main kitchen roll.
  const { kotFallbackKey, kotCopyKeys } = areaPrintersFor(order, restaurant);
  // The hall counter and the main kitchen each take the whole ticket; the station
  // slips still print alongside, so a farshan line shows up on both.
  const groups = applyKotCopies(
    splitKotByPrinter(routedItems, stations, kotFallbackKey),
    routedItems,
    { copyKeys: kotCopyKeys, fallbackKey: kotFallbackKey },
  );
  if (!groups.length) return { printed: false, reason: 'no_items' };

  let printedAny = false;
  for (const group of groups) {
    let buffer;
    try {
      buffer = buildEscPosKOT(order, restaurant, { sequence, isReprint, items: group.items });
    } catch (err) {
      console.error('[kot] build failed:', err.message);
      continue;
    }
    try {
      // One ticket per printer. A failure on the dessert printer must not stop the
      // main kitchen slip, so each is queued independently.
      await queuePrintJob(restaurantId, buffer, {
        type: 'kot',
        printerKey: group.printerKey,
        label: group.stationName ? `${label} [${group.stationName}]` : label,
      });
      printedAny = true;
    } catch (err) {
      console.error(`[kot] print failed for ${group.printerKey}:`, err.message);
    }
  }
  if (!printedAny) return { printed: false, reason: 'print_failed' };

  // Stamp audit. For reprints we still append (audit trail), but the snapshot
  // is whatever was sent — literally `routedItems`, not a second independent
  // computation of it. The two used to be computed separately and agreed by
  // coincidence in every existing case; the onlyItems fix above only touched
  // one of them; reusing it here is what keeps the audit trail from ever
  // drifting from the actual ticket again.
  const itemSnapshot = routedItems;
  try {
    await Order.findByIdAndUpdate(order._id, {
      $push: {
        kotPrints: {
          sequence,
          isReprint,
          triggeredBy: opts.triggeredBy || (isReprint ? 'manual-reprint' : 'auto-punch'),
          itemSnapshot,
          printedAt: new Date(),
        },
      },
    });
  } catch (err) {
    console.error('[kot] audit-write failed:', err.message);
    // Don't fail the call — the slip already printed.
  }

  console.log(`[kot] ${isReprint ? 'Reprinted' : 'Printed'} ${label}`);
  const itemCount = itemSnapshot.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
  return { printed: true, sequence, itemCount };
}
