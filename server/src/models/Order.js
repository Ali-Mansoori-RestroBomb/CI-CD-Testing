import mongoose from 'mongoose';
import readCacheInvalidation from './plugins/readCacheInvalidation.js';
import { getNextToken } from '../services/token.service.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import OrderNumberCounter from './OrderNumberCounter.js';

const { Schema } = mongoose;

const SelectedModifierSchema = new Schema(
  {
    modifierGroupId: { type: String },
    optionId: { type: String },
    label: { type: String },
    priceAdjust: { type: Number, default: 0 },
  },
  { _id: false }
);

const ComboSelectionSchema = new Schema(
  {
    step: { type: String },
    menuItemId: { type: Schema.Types.ObjectId },
    name: { type: String },
    variantId: { type: String },
  },
  { _id: false }
);

const OrderItemSchema = new Schema({
  menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
  /**
   * The aggregator's own id for this line (Swiggy `item_id` / Zomato `itemId`).
   * Aggregator lines arrive with this and no `menuItemId`; the webhook already
   * set it on every Swiggy/Zomato order line, but strict mode dropped it here,
   * so a stored aggregator order identified its dishes by nothing at all. That
   * is what a rejection needs to give the right stock back — it must resolve
   * the same lines the arrival deducted, and there was no field left to do it
   * with. Absent on every non-aggregator channel.
   */
  externalItemId: { type: String },
  name: { type: String },
  price: { type: Number },
  quantity: { type: Number, required: true },
  /**
   * Rung on Fast POS as a typed name + typed price, with no menu item behind it.
   *
   * NOT inferred from a null menuItemId: an unmapped aggregator line is also null
   * there, and sweeping those into the reconciliation queue would bury the real
   * ones. This says a human typed it.
   */
  isOpenItem: { type: Boolean },
  /** Staff id that typed the open line. A free-text price is only as safe as the
   *  trail behind it, and orders do not otherwise record who punched them. */
  openItemBy: { type: String },
  instructions: { type: String },
  variantKey: { type: String },
  variantLabel: { type: String },
  selectedModifiers: { type: [SelectedModifierSchema], default: undefined },
  courseOrder: { type: Number },
  /**
   * The menu category this line was ordered from, snapshotted at punch time.
   * A kitchen station may claim whole categories, and the router only ever sees
   * the line — without this it could not tell a latte from a sandwich, since
   * both are course 5 on most cafe menus. Snapshotted, not looked up, so
   * recategorising a dish tomorrow cannot re-route tickets already cooking.
   */
  category: { type: String },
  /**
   * Snapshotted from MenuItem.taxExempt at punch time (or forced true for an
   * open item — a typed line has no fixed retail price to have baked GST into,
   * so it defaults to exempt rather than inheriting the outlet's rate). Read by
   * computeBill() to exclude this line from the taxable base. Snapshotted, not
   * looked up, for the same reason category is: flipping a menu item's tax
   * status tomorrow must not change tax on a bill already printed or settled.
   */
  taxExempt: { type: Boolean },
  /**
   * Which round this line arrived in. 1 (or absent) = the punch that opened the
   * order; 2,3… = Flash POS "continue order" rounds appended to the same token.
   * Drives the round grouping in the token tab sheet and the per-round KOT.
   */
  roundSeq: { type: Number },
  source: { type: String, enum: ['manual', 'upsell', 'checkout_upsell', 'reorder', 'mood', 'waiter'], default: 'manual' },
  /** Cafe KDS: prepared quantity so far (when === quantity, line is done). */
  preparedQty: { type: Number, default: 0 },
  /** Cafe/QSR per-item serve (handed to customer). Order flips to 'served' when all non-voided items are served. */
  served: { type: Boolean, default: false },
  servedAt: { type: Date },
  isCombo: { type: Boolean, default: false },
  comboTemplateId: { type: Schema.Types.ObjectId },
  comboSelections: { type: [ComboSelectionSchema], default: undefined },
  billAdjustment: {
    originalQty: { type: Number },
    originalPrice: { type: Number },
    adjustedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    adjustedAt: { type: Date },
    reason: {
      type: String,
      enum: ['cancelled', 'wrong_qty', 'wrong_price', 'customer_complaint', 'other'],
    },
    reasonNote: { type: String },
    voided: { type: Boolean, default: false },
    /**
     * Set only when the acting staff member explicitly chose "refund" while
     * voiding this line on an already-settled (paid) order — a plain void
     * (e.g. a goodwill comp) leaves this unset. Audit-trail note only: it
     * does not itself move money in cash/UPI/gateway records (BUG-004).
     * amount is the line's value at void time (lineTotal() before voiding).
     */
    refund: {
      amount: { type: Number },
      approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      approvedAt: { type: Date },
    },
  },
});

const ManualDiscountSchema = new Schema(
  {
    /** Human-readable preset label (e.g. "10% off", "Staff discount"). */
    name: { type: String },
    /** "percentage" | "fixed" — may arrive as `type` from the client and normalised by the controller. */
    discountType: { type: String, enum: ['percentage', 'fixed'] },
    value: { type: Number },
    /** Pre-computed flat discount amount written by the controller after billing. */
    amount: { type: Number },
    maxAmount: { type: Number },
  },
  { _id: false }
);

const OrderSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    orderNumber: { type: String },
    // Dine-in check numbering: a table's bill number (one per session). Null on standalone
    // orders → reads fall back to orderNumber. Later rounds set it to the session's base number.
    checkNumber: { type: String, index: true },
    roundSeq: { type: Number, default: 1 }, // 1 = first round / standalone; 2,3… = later rounds
    tokenNumber: { type: Number },
    // Business day the CURRENT tokenNumber was minted on — not createdAt, which
    // never changes. Lets the token-rollover sweep (cron.service.js) tell "was
    // this number minted before today's business day rolled over" for a
    // standalone counter/Flash-POS tab (no TableSession to track it on).
    tokenMintedAt: { type: Date, default: null },
    orderType: { type: String, enum: ['dine_in', 'delivery', 'counter'], required: true },
    /**
     * Intake channel — which surface created this order. Distinguishes the three
     * flows that all use orderType:'counter' (self-order QR, kiosk, staff punch).
     *   pos        — staff-punched (Fast POS / take-order). Default.
     *   self_qr    — customer's own phone via the printed self-order QR.
     *   kiosk      — locked-tablet kiosk app.
     *   qr_dinein  — dine-in QR-scan flow.
     *   online     — aggregator / online-direct.
     */
    intake: { type: String, enum: ['pos', 'self_qr', 'kiosk', 'qr_dinein', 'online'], default: 'pos' },
    /** Customer-app location check (flags.pwaGeofence). Absent when the check did not
     *  run. 'no_location' = the phone shared no position: staff should check the table. */
    locationCheck: {
      type: new Schema({
        verdict: { type: String, enum: ['ok', 'no_location'] },
        distanceMeters: { type: Number },
        accuracy: { type: Number },
      }, { _id: false }),
      default: undefined,
    },
    tableId: { type: Schema.Types.ObjectId, ref: 'Table' },
    tableNumber: { type: Number },
    /**
     * Table.label at punch time (e.g. "P-1" for a spot the owner numbers
     * differently from its internal `tableNumber`). Snapshotted, same reason
     * billedByName is: a table relabelled tomorrow must not rewrite what a
     * ticket already printed. Falls back to tableNumber wherever this is
     * absent (every order punched before this field existed, or a table with
     * no custom label).
     */
    tableLabel: { type: String },
    sessionId: { type: Schema.Types.ObjectId, ref: 'TableSession' },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    customerName: { type: String },
    customerPhone: { type: String },
    /**
     * Staff display name at punch time — printed on the classic bill's
     * "Cashier:" line. Snapshotted, not a ref: a captain who is renamed or
     * deactivated tomorrow must not change who a printed bill says rang it.
     * Absent on the unauthenticated diner endpoint (no staff involved) and on
     * any order created before this field existed.
     */
    billedByName: { type: String },
    /**
     * Staff id (the owner's is the restaurant's) that punched this order. Chotu
     * tells THIS person when it is ready — they carry it to the table. Absent on
     * the customer PWA and on orders punched before this existed; the ready
     * notice then goes to whoever is on the floor.
     */
    punchedBy: { type: Schema.Types.ObjectId },
    /** Order source for cloud kitchens: direct (PWA), swiggy, zomato, other. */
    source: { type: String, enum: ['direct', 'swiggy', 'zomato', 'other'], default: 'direct' },
    /** Offline-mode provenance — set when an order was created on a disconnected
     *  device and replayed on reconnect. clientOpId is the idempotency key. */
    offline: {
      clientOpId: { type: String },
      deviceId: { type: String },
      /** Deprecated with the NumberLease removal (2026-08-10). Kept so historical
       *  orders keep their provenance; never written by new code. */
      leaseId: { type: String },
      /** The label this order carried while it existed only on the device, e.g. "A-3".
       *  It is what printed on the offline KOT/bill, so it stays on the order for ever:
       *  the paper slip a customer walked out with has to remain findable. The real
       *  orderNumber/tokenNumber are assigned server-side at replay. */
      ref: { type: String },
      origin: { type: String, enum: ['offline_device', 'offline_relay'] },
    },
    delivery: {
      address: { type: String },
      landmark: { type: String },
      phone: { type: String },
      riderId: { type: Schema.Types.ObjectId, ref: 'Rider' },
      riderName: { type: String },
      /** Rider named for this run. Naming does NOT dispatch — see delivery.dispatchedAt. */
      assignedAt: { type: Date },
      assignedBy: { type: Schema.Types.ObjectId, ref: 'Staff' },
      /**
       * The moment the food actually left. This — not assignment — flips status to
       * out_for_delivery and starts the delivery clock. `pickedUpAt` mirrors it.
       */
      dispatchedAt: { type: Date },
      dispatchedBy: { type: String, enum: ['rider', 'staff'] },
      /** Staff id or Rider id, per dispatchedBy. Not a ref — the collection differs. */
      dispatchedByUser: { type: Schema.Types.ObjectId },
      /** Staff sent it out before the kitchen marked it ready. Recorded, not forbidden. */
      dispatchedEarly: { type: Boolean, default: false },
      /** Every rider this run has been on, so reassignment keeps a timeline. */
      riderHistory: {
        type: [{
          _id: false,
          riderId: { type: Schema.Types.ObjectId, ref: 'Rider' },
          riderName: { type: String },
          assignedAt: { type: Date },
          clearedAt: { type: Date },
        }],
        default: undefined,
      },
      pinCode: { type: String },
      customerCoords: [Number],
      locationSource: { type: String, enum: ['gps', 'pincode'] },
      distanceKm: { type: Number },
      deliveryBufferMinutes: { type: Number },
      estimatedDeliveryMinutes: { type: Number },
      pickedUpAt: { type: Date },
      deliveredAt: { type: Date },
      actualDeliveryMinutes: { type: Number },
    },
    items: [OrderItemSchema],
    subtotal: { type: Number },
    deliveryCharge: { type: Number, default: 0 },
    charges: {
      type: [{
        _id: false,
        name: { type: String, required: true },
        amount: { type: Number, required: true },
        source: { type: String, enum: ['preset', 'adhoc'], default: 'adhoc' },
        chargeId: { type: Schema.Types.ObjectId },
      }],
      default: [],
    },
    roundOff: { type: Number, default: 0 },
    /**
     * Total ₹ discount applied to THIS order at settle (manual/preset + offer,
     * mutually exclusive at the settle endpoints). Written by the settle paths so
     * the Orders list, order drawer, and analytics reflect the discount. For
     * dine-in the session-level discount is distributed across the session's
     * rounds proportional to each round's subtotal.
     */
    discountAmount: { type: Number, default: 0 },
    total: { type: Number },
    status: {
      type: String,
      enum: [
        'pending_approval',
        'rejected',
        'payment_pending',
        'received',
        'preparing',
        'ready',
        'served',
        'out_for_delivery',
        'delivered',
        'cancelled',
      ],
      default: 'received',
    },
    /**
     * Fast POS "Send Bill": the cashier stamped this when the diner asked for the
     * bill, on a counter/takeaway/delivery order — same idiom as TableSession's
     * own billRequestedAt for the dine-in flow, but staff-initiated rather than
     * diner-initiated (there is no customer-facing session here to request from).
     * Gated behind settings.fastPos.billOnRequest at the controller. Unset means
     * the bill has not been sent yet; it does not itself mean the order is paid —
     * see payment.status for that.
     */
    billRequestedAt: { type: Date },
    tableType: { type: String, enum: ['dine_in', 'room', 'counter'], default: 'dine_in' },
    /**
     * The hall or counter this order was taken in, snapshotted at punch. It picks
     * the bill printer and the fallback KOT printer (utils/areaPrinters.js).
     *
     * A snapshot, not a lookup: renaming an area must not re-route bills already
     * printed, and printing must not need a Table read. Declared here or strict
     * mode drops it silently — the way externalItemId was lost once already.
     */
    serviceArea: { type: String },
    captainNote: { type: String },
    captainActedBy: { type: Schema.Types.ObjectId, ref: 'Staff' },
    captainActedAt: { type: Date },
    payment: {
      method: {
        type: String,
        // Gateway kinds (razorpay/…) + the general settle methods (cash/upi/card/online/manual)
        // so a dine-in settle can stamp the actual tender used.
        enum: ['cash', 'razorpay', 'cashfree', 'phonepe', 'paytm', 'manual', 'upi', 'card', 'online'],
        default: 'cash',
      },
      status: {
        type: String,
        enum: ['pending', 'created', 'paid', 'failed', 'refunded'],
        default: 'pending',
      },
      gatewayOrderId: { type: String },
      gatewayPaymentId: { type: String },
      gatewaySignature: { type: String },
      amount: { type: Number },
      currency: { type: String, default: 'INR' },
      paidAt: { type: Date },
      failedAt: { type: Date },
      failureReason: { type: String },
      attempts: { type: Number, default: 0 },
      /**
       * sha256 of the one-time token create-order hands the device that started this
       * payment (kiosk / counter QR). /payments/abandon requires the token, so only that
       * device can give up on the payment. Never selected by default — no order read
       * may carry it.
       */
      clientTokenHash: { type: String, select: false },
      /** Split-tender lines copied from the session settle. Mirrors TableSession.payment.split. */
      split: {
        type: [{
          _id: false,
          method: { type: String, enum: ['cash', 'upi', 'card', 'online', 'manual'] },
          amount: { type: Number },
        }],
        default: undefined,
      },
    },
    isTakeaway: { type: Boolean, default: false },
    estimatedTime: { type: Number },
    preparingAt: { type: Date },
    readyAt: { type: Date },
    servedAt: { type: Date },
    moodSelected: { type: String },
    appliedOffer: {
      offerId: { type: Schema.Types.ObjectId, ref: 'Offer' },
      code: { type: String },
      label: { type: String },
      discountAmount: { type: Number, default: 0 },
    },
    appliedCombos: {
      type: [{
        offerId: { type: Schema.Types.ObjectId, ref: 'Offer' },
        label: { type: String },
        comboPrice: { type: Number },
        sets: { type: Number, default: 1 },
        discountAmount: { type: Number, default: 0 },
      }],
      default: undefined,
    },
    waveProgress: {
      type: [{
        courseOrder: { type: Number, required: true },
        stationName: { type: String },
        status: { type: String, enum: ['queued', 'active', 'done_cooking', 'served'], default: 'queued' },
        firedAt: { type: Date },
        completedAt: { type: Date },
        servedAt: { type: Date },
      }],
      default: undefined,
    },
    paymentMethod: { type: String, enum: ['cash', 'upi', 'card', 'online', 'manual'], default: null },
    delayNotifiedAt: { type: Date },
    isReviewed: { type: Boolean, default: false },
    reviewPromptSentAt: { type: Date },
    printedAt: { type: Date },
    /**
     * Staff ticked "Skip KOT" when punching: the kitchen is not making this one
     * (already handed over, carried over from a verbal order, a repeat). It must
     * stay off the kitchen board as well as the printer — the flag used to gate
     * only the print, so the order still landed on the KDS / Pickup board
     * (#313). Every kitchen-view read filters on it; a later round sent without
     * the skip clears it so the kitchen sees food it does have to cook.
     */
    kotSkipped: { type: Boolean, default: false },
    /**
     * Audit trail of KOT slips printed for this order.
     * - sequence: 1 = initial auto-print, 2..N = subsequent reprints
     * - itemSnapshot: items as they appeared on the slip (frozen at print time
     *   so menu renames don't rewrite history)
     */
    kotPrints: {
      type: [{
        _id: false,
        sequence: { type: Number, required: true },
        isReprint: { type: Boolean, default: false },
        // 'reconcile' is kot.service.js's third real value (order.controller.js's
        // "add items to an existing round" path) — omitting it here did nothing at
        // WRITE time (printOrderKOT writes via findByIdAndUpdate + $push, which
        // skips validators), so it landed silently. The first plain .save() on that
        // same order afterward — settle, cancel, decrement, any of them — validates
        // the whole document and refused it. The Paratha Point, 2026-09-11.
        triggeredBy: { type: String, enum: ['auto-punch', 'manual-reprint', 'reconcile'] },
        itemSnapshot: {
          type: [{
            _id: false,
            name: { type: String },
            quantity: { type: Number },
            variantLabel: { type: String },
            /**
             * The KEY, not just the label. printableVariant decides whether a
             * variant prints by key (AC / non_ac are a seating zone and must
             * never reach a ticket); a snapshot carrying only the label makes
             * that undecidable. This schema is strict, so leaving it out
             * stripped the key on save and every REPRINT — which replays this
             * snapshot, not order.items — printed "AC" again.
             */
            variantKey: { type: String },
            modifiers: [String],
            specialInstructions: { type: String },
            stationName: { type: String },
            /**
             * Station routing (#30) resolves by named dish -> category -> course.
             * Without these, a reprint (which replays THIS snapshot, not
             * order.items) can only ever match by stationName/courseOrder —
             * named-dish and category claims would silently fall back to the
             * default printer on every reprint. Frozen at print time, same as
             * every other field here: a reprint must not drift onto whatever
             * the dish's category/course happen to be today.
             */
            menuItemId: { type: Schema.Types.ObjectId },
            category: { type: String },
            courseOrder: { type: Number },
          }],
          default: undefined,
        },
        printedAt: { type: Date, default: Date.now },
      }],
      default: [],
    },
    /** Aggregator dedupe key. Scoped by restaurantId + externalVendor. */
    externalOrderId: { type: String },
    externalVendor: { type: String, enum: ['swiggy', 'zomato'] },
    /** Raw Dyno webhook payload — kept for debugging + reconciliation. */
    externalRawPayload: { type: Schema.Types.Mixed },
    /** Polling-based action state machine for Dyno aggregator orders.
     *  0=new, 1=please-accept, 2=accepted, 3=please-ready, 4=ready,
     *  5=please-reject (TBD pending Dyno confirmation), 6=rejected (TBD). */
    dynoStatusCode: { type: Number, default: 0 },
    dynoStatusResponse: { type: Schema.Types.Mixed },
    dynoStatusUpdatedAt: { type: Date },
    billing: {
      gstin: { type: String, default: null },
      legalName: { type: String, default: null },
      isB2B: { type: Boolean, default: false },
    },
    /**
     * Connect: true business timestamp of the order (when the customer actually placed it).
     * Set by POS mappers (e.g. petpooja mapOrders, manualMapping.service) from the source record.
     * May be absent on native (PWA/POS) orders — consumers should fall back to `createdAt` when null.
     * Indexed to support firstPulse aggregations and analytics over imported historical data.
     */
    placedAt: { type: Date, index: true },
    /** Connect: origin of this row — 'native' (PWA/POS) or imported from a third-party POS. */
    dataOrigin: {
      kind: { type: String, enum: ['native', 'petpooja', 'tmbill', 'dotpe', 'posist', 'ristro365', 'other'], default: 'native', index: true },
      importId: { type: Schema.Types.ObjectId, ref: 'ConnectImport', index: true },
      importedAt: { type: Date },
    },
    cancelReason: { type: String },
    cancelledBy: { type: String },
    cancelledAt: { type: Date },
    /**
     * When a WHOLE-order stock deduction last succeeded for this order.
     *
     * Only the aggregator arrival path writes it today, and only the aggregator
     * restore paths read it. That asymmetry is deliberate: aggregator orders
     * never deducted anything before this slice, so an aggregator order with no
     * marker provably consumed nothing and must not be "restored" — whereas
     * every other channel has deducted at punch for years, and gating those on a
     * marker no in-flight order carries would stop restoring stock that really
     * was taken. Widening this to the other channels needs a backfill first.
     */
    stockAppliedAt: { type: Date },
    /**
     * When the once-per-bill stock restore was claimed for this order.
     *
     * A bill can die more than once — drawer Reject, then a status PATCH to
     * cancelled, then Dyno reporting 6 — and each death path used to hand the
     * whole bill back again, so a carry bag went 100 → 99 → 100 → 101. Claimed
     * with a conditional update (the same first-to-ack pattern PrintJob uses),
     * so only the winner restores. Per-item voids and decrements are NOT
     * guarded — they legitimately restore many times for one order.
     */
    stockRestoredAt: { type: Date },
    /**
     * Discount applied at counter-order settle time (FastPOS / OrdersPage Settle sheet).
     * Mirrors the semantics of TableSession.manualDiscount but lives on the Order itself
     * because counter orders are not wrapped in a session.
     */
    manualDiscount: { type: ManualDiscountSchema, default: undefined },
    // Changed after it was punched — an Edit-panel reconcile (items, qty,
    // discount, charges, payment method) or an item removed/voided. Stamped by
    // recordOrderAudit (services/orderAudit.service.js), the one place every such
    // change is logged, so no edit path can forget it. Drives the Orders page
    // "Edited" flag and filter; the full before/after stays in OrderAudit.
    editCount: { type: Number, default: 0 },
    editedAt: { type: Date, default: null },
    editKinds: { type: [String], default: undefined }, // 'edited' | 'item_removed'
    // Bogus / internal punch — food that hit the kitchen but is NOT a sale
    // (staff meals, complimentary, tasting, owner, remake). Excluded from all revenue.
    internal: {
      isInternal: { type: Boolean, default: false },
      reason: { type: String, enum: ['staff_meal', 'complimentary', 'tasting', 'owner', 'remake'] },
      staffId: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
      staffName: { type: String, default: '' },
      costValue: { type: Number, default: 0 },
      menuValue: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

/**
 * One-time-per-restaurant seed: the MAX-scan computeNextOrderNumber used to run
 * on EVERY order (PERF-001 — cost grows with lifetime order count, and two
 * concurrent punches could read the same MAX and collide). Now only runs once,
 * the first time a restaurant's OrderNumberCounter doc doesn't exist yet, to
 * pick numbering up exactly where the scan-based scheme left off.
 *
 * This used to also skip past any active offline NumberLease, so an online order could
 * never land inside a range reserved to a disconnected device. That join is gone with
 * the leases (2026-08-10): offline devices no longer reserve numbers at all, they label
 * their orders in their own namespace and get a real number at replay.
 *
 * Removing the join is also what makes the 98 stale leases on prod stop mattering: they
 * were never expired, and every one of them was still pushing this sequence up — Sip &
 * Kush reached ORD-6253 on 1,692 real orders. Numbers never move backwards (MAX+1 over
 * real orders), so nothing already issued is affected.
 */
async function computeMaxExistingOrderNumber(restaurantId) {
  const result = await mongoose.model('Order').aggregate([
    { $match: { restaurantId, orderNumber: { $regex: /^ORD-\d+$/ } } },
    {
      $project: {
        num: {
          $toLong: { $arrayElemAt: [{ $split: ['$orderNumber', '-'] }, 1] },
        },
      },
    },
    { $group: { _id: null, max: { $max: '$num' } } },
  ]);
  return result[0]?.max ?? 0;
}

/**
 * Compute the next order number for a restaurant via an atomic per-restaurant
 * counter ($inc on OrderNumberCounter) instead of scanning every historical
 * order and taking MAX+1 (PERF-001). This is both faster (O(1) instead of
 * O(lifetime order count) on every single order) and race-safe: MAX+1 could
 * have two concurrent punches both read the same MAX before either saved,
 * producing a duplicate orderNumber — $inc on a single document is atomic, so
 * that collision is now structurally impossible.
 */
async function computeNextOrderNumber(restaurantId) {
  // Fast path — the overwhelming majority of calls: the counter already
  // exists for this restaurant, one atomic increment, no scan.
  let counterDoc = await OrderNumberCounter.findOneAndUpdate(
    { restaurantId },
    { $inc: { seq: 1 } },
    { returnDocument: 'after' }
  );

  if (!counterDoc) {
    // First order for this restaurant since this migration shipped — seed the
    // counter from the historical MAX (once, ever, per restaurant), then claim
    // the next number. If two concurrent "first ever" requests race here, only
    // one of them actually inserts the seed doc (the unique index on
    // restaurantId enforces that); the other gets a duplicate-key error, which
    // just means the seed already landed — it falls through to the same $inc
    // below as the fast path would.
    const seed = await computeMaxExistingOrderNumber(restaurantId);
    try {
      await OrderNumberCounter.create({ restaurantId, seq: seed });
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
    counterDoc = await OrderNumberCounter.findOneAndUpdate(
      { restaurantId },
      { $inc: { seq: 1 } },
      { returnDocument: 'after' }
    );
  }

  return `ORD-${String(counterDoc.seq).padStart(4, '0')}`;
}

OrderSchema.pre('save', async function (next) {
  if (this.isNew && !this.orderNumber) {
    this.orderNumber = await computeNextOrderNumber(this.restaurantId);
  }
  // Daily "Order #": every new order (dine-in, delivery, counter, aggregator)
  // gets a per-business-day sequential token, unless one was already assigned
  // (offline replay carries its leased token — never overwrite it). The counter
  // resets per business day in the outlet's timezone (businessDayStart aware).
  if (this.isNew && this.tokenNumber == null) {
    let tz = 'Asia/Kolkata';
    let offset = 0;
    const Restaurant = mongoose.models.Restaurant;
    if (Restaurant && this.restaurantId) {
      const r = await Restaurant.findById(this.restaurantId)
        .select('settings.timezone settings.businessDayStart')
        .lean();
      tz = r?.settings?.timezone || 'Asia/Kolkata';
      offset = businessDayOffsetMinutes(r);
    }
    this.tokenNumber = await getNextToken(this.restaurantId, tz, offset);
    this.tokenMintedAt = new Date();
  }
  next();
});

/**
 * Override the instance `save()` to add a retry loop for E11000
 * duplicate-key errors on the orderNumber unique index.
 *
 * Why override `save` (the document method) rather than `statics.create`
 * or a post-save error hook?
 *   - A `statics.create` override only protects `Order.create(...)`.  The
 *     primary order paths (`order.controller.js`) use
 *     `new Order(data); await order.save()`, which would bypass it and
 *     get no retry.  Overriding `save` covers BOTH idioms because
 *     `Model.create()` internally calls `doc.save()`.
 *   - A post-save error hook is unreliable here: Mongoose's
 *     error-middleware `next()` only suppresses the error at the
 *     outermost save layer, so 3+ concurrent creates still surface
 *     E11000 to the caller even though the doc landed in the DB.
 *
 * The retry reuses the SAME document instance (callers keep their
 * reference for post-save work like socket emits / offer bumps): on
 * collision we clear `orderNumber` so the pre-save hook recomputes
 * max+1 against the now-higher maximum, then re-run the underlying save.
 * The insert failed, so the doc is still `isNew` and the next attempt
 * races for the next free slot.  With N concurrent creates the worst
 * case is N-1 retries for the last one to land.
 */
const _baseSave = mongoose.Model.prototype.save;
// Deliberately overrides save() (the retry above); suppressWarning silences
// Mongoose's boot-time "method name save is used internally" warning.
OrderSchema.method('save', async function saveWithOrderNumberRetry(...args) {
  const MAX_RETRIES = 5;
  for (let attempt = 0; ; attempt++) {
    try {
      return await _baseSave.apply(this, args);
    } catch (err) {
      const isOrderNumberDup =
        err?.code === 11000 &&
        (err.keyPattern?.orderNumber ||
          String(err.message).includes('orderNumber'));
      if (isOrderNumberDup && attempt < MAX_RETRIES && this.isNew) {
        // Another concurrent insert claimed this number; clear it so the
        // pre-save hook recomputes max+1 on the next attempt.
        this.orderNumber = undefined;
        continue;
      }
      throw err;
    }
  }
}, { suppressWarning: true });

/**
 * Belt-and-suspenders override for the static `create()`.  Mongoose's
 * `Model.create()` internally calls `doc.save()`, so the retry loop above
 * already fires — these loops therefore NEST (worst case ~36 attempts for
 * 5+1 retries each).  This wrapper exists so callers using
 * `Order.create(...)` (e.g. the aggregator webhook + sync paths) get
 * their own outer retry shell and a FRESH document on each attempt, which
 * forces the pre-save hook to recompute max+1 against the now-higher
 * maximum.  Keep the code as-is; the nesting is harmless.
 */
const _baseCreate = mongoose.Model.create;
OrderSchema.statics.create = async function (...args) {
  const MAX_RETRIES = 5;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await _baseCreate.apply(this, args);
    } catch (err) {
      if (
        attempt < MAX_RETRIES &&
        err?.code === 11000 &&
        (err.keyPattern?.orderNumber ||
          String(err.message).includes('orderNumber'))
      ) {
        continue;
      }
      throw err;
    }
  }
};

OrderSchema.index({ restaurantId: 1, orderNumber: 1 }, { unique: true });
// Idempotency: a given offline clientOpId maps to at most one order per restaurant.
OrderSchema.index(
  { restaurantId: 1, 'offline.clientOpId': 1 },
  { unique: true, partialFilterExpression: { 'offline.clientOpId': { $type: 'string' } } },
);
OrderSchema.index({ restaurantId: 1, status: 1 });
OrderSchema.index({ restaurantId: 1, status: 1, tableType: 1 });
// Cover the hottest read shape: filter by restaurantId (+ optionally status) over a
// createdAt window, sorted by createdAt. Used by the dashboard today-summary, KDS /
// pipeline-counts, the orders list, the shift/drawer widget and analytics — all of which
// previously seeked on the restaurantId prefix and sorted createdAt in memory.
OrderSchema.index({ restaurantId: 1, createdAt: -1 });
// Orders page "Edited" filter — only edited orders carry the field.
OrderSchema.index({ restaurantId: 1, editedAt: -1 }, { partialFilterExpression: { editedAt: { $type: 'date' } } });
OrderSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
// Backs the ETA historical queries (filter by restaurant+status+createdAt window,
// sort by readyAt) so they use an index instead of an in-memory sort.
OrderSchema.index({ restaurantId: 1, readyAt: -1 });
// Backs both the rollover sweep's "still open, not yet on today's token" scan and
// listOrders's tokenMintedAt-based day-membership candidate pass.
OrderSchema.index({ restaurantId: 1, tokenMintedAt: -1 });
// PERF-002: the rollover sweep's openCounterFilter ({orderType:'counter', sessionId
// missing/null, status not cancelled/rejected, payment.status not paid}) had no
// index touching orderType/payment.status at all, so `Order.distinct('restaurantId',
// openCounterFilter)` — which runs every minute and, unlike the per-restaurant scan
// above, has no restaurantId to seek on — fell back to a full collection scan (Atlas
// Performance Advisor: ~51,700 docs scanned per run). orderType leads because
// 'counter' narrows the collection hardest before restaurantId even matters.
OrderSchema.index({ orderType: 1, restaurantId: 1, sessionId: 1, createdAt: 1, 'payment.status': 1, status: 1 });
// PERF-013: the WhatsApp review-nudge cron (every 15 min, no restaurantId scope —
// it runs across every tenant in one query) filters by status/reviewPromptSentAt/
// updatedAt with no supporting index at all, so it fell back to a full collection
// scan (Atlas: 6.4M docs examined per doc returned, 471ms avg). Regular compound
// index, not partial — reviewPromptSentAt: null must also match documents where
// the field was never set, and partialFilterExpression's null-equality semantics
// don't reliably line up with that for every Mongo version.
OrderSchema.index({ status: 1, reviewPromptSentAt: 1, updatedAt: 1 });
OrderSchema.index({ sessionId: 1 });
OrderSchema.index({ customerId: 1 });
OrderSchema.index({ 'payment.gatewayOrderId': 1 }, { sparse: true });

// Use partialFilterExpression (not sparse:true) so the unique constraint
// only covers aggregator orders that actually carry an externalOrderId.
// With sparse:true the index includes every document where *any* indexed
// field is present — because restaurantId is always set, that meant every
// order was indexed and two regular (non-aggregator) orders for the same
// restaurant would collide on (rid, null, null).
OrderSchema.index(
  { restaurantId: 1, externalVendor: 1, externalOrderId: 1 },
  { unique: true, partialFilterExpression: { externalOrderId: { $type: 'string' } } }
);

OrderSchema.index(
  { restaurantId: 1, dynoStatusCode: 1, dynoStatusUpdatedAt: -1 },
  { sparse: true }
);

// Shared board reads (services/readCoalescer.js) are invalidated on every write.
OrderSchema.plugin(readCacheInvalidation);

export default mongoose.model('Order', OrderSchema);
