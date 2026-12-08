import mongoose from 'mongoose';
import { planCacheInvalidation } from './plugins/authCacheInvalidation.js';

const { Schema } = mongoose;

export const KDS_TICKET_COLORS = ['blue', 'red', 'violet', 'teal', 'orange', 'pink', 'green', 'slate'];

const RestaurantSchema = new Schema(
  {
    name: { type: String, required: true },
    slug: { type: String, unique: true, sparse: true },
    /** Denormalized chain membership. Source of truth is RestaurantGroup.branches[]; kept in sync on attach/detach. */
    groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', default: null, index: true },
    owner: {
      name: { type: String, required: true },
      // Optional since instant onboarding (2026-10-02): many owners have no
      // email to hand. Uniqueness is a partial index below — a field-level
      // `unique` would collide on every absent value.
      email: {
        type: String,
        set: (v) => {
          if (v == null) return undefined;
          const t = String(v).trim();
          return t === '' ? undefined : t;
        },
      },
      phone: { type: String, required: true },
      passwordHash: { type: String, required: true },
      // Set when an admin generated the password (they have seen it). Login
      // reports it; the owner may skip, and is asked again next login.
      mustChangePassword: { type: Boolean, default: false },
      otpCode: { type: String },
      otpExpiresAt: { type: Date },
      otpAttempts: { type: Number, default: 0 },
      otpLockedUntil: { type: Date },
    },
    logo: { type: String },
    /**
     * Print-ready derivatives of `logo`, produced in the browser at upload time.
     *
     * Thermal printers are 1-bit: no greyscale, no colour. A photo or a coloured
     * mark dithers into mush at 384 dots, so the owner converts + previews the
     * monochrome version before saving, and we store exactly what will print.
     *
     * Done client-side deliberately — canvas already decodes every image format,
     * which avoids a native server dependency (sharp/canvas) for one small feature.
     *
     * - `dataUrl` — monochrome PNG data URI. Inlined into the browser-print bill so
     *   there is no network fetch racing `window.print()` (a remote <img> can print
     *   blank).
     * - `escpos`  — base64 of the packed 1-bit raster rows fed to ESC/POS `GS v 0`.
     * - `width`   — dots, always a multiple of 8 (GS v 0 addresses whole bytes).
     */
    logoPrint: {
      dataUrl: { type: String },
      escpos: { type: String },
      width: { type: Number },
      height: { type: Number },
    },
    city: { type: String },
    address: { type: String },
    addressLine2: { type: String },
    state: { type: String },
    stateCode: { type: String },
    pincode: { type: String },
    /** GeoJSON Point for radius-based delivery. [longitude, latitude]. Omit until coords exist — default type-only Point breaks 2dsphere index. */
    location: {
      type: { type: String, enum: ['Point'] },
      coordinates: [Number],
    },
    gstin: { type: String },
    /** FSSAI licence number, printed under the GSTIN on the bill. Legally required
     *  on a food bill in India, and we had nowhere to put it. */
    fssai: { type: String },
    legalName: { type: String },
    plan: {
      tier: {
        type: String,
        enum: ['starter', 'growth', 'pro', 'enterprise', 'custom', 'marketing'],
        default: 'starter',
      },
      billingInterval: {
        type: String,
        enum: ['monthly', 'yearly'],
        default: 'monthly',
      },
      isActive: { type: Boolean, default: false },
      activatedAt: { type: Date },
      activatedBy: { type: String },
      notes: { type: String },
      trialEndsAt: { type: Date },
      chotuTrialEndsAt: { type: Date }, // B10: Chotu Full trial expiry
      trialTableLimit: { type: Number, default: 2 },
      currentPeriodEndsAt: { type: Date },
      featureOverrides: { type: Schema.Types.Mixed },
      tableLimitOverride: { type: Number, default: null },
      orderLimit: { type: Number, default: null },
      customMonthlyPrice: { type: Number },
      customLabel: { type: String },
      planTemplateKey: { type: String },
    },
    segment: {
      type: String,
      enum: ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel', 'other'],
      default: null,
    },
    settings: {
      /**
       * Owner opt-outs, keyed by plan-feature name: `{ digest: false }`.
       *
       * The third and last layer in `getPlanFeatures()` — it can only SUBTRACT from
       * what the tier and any hand-granted overrides allow, so a `true` here grants
       * nothing. Absent on every store that has not visited the Smart Features
       * screen, which is what makes the layer safe to deploy.
       */
            customWakeWord: {
        phrase: { type: String, default: '' },
        enabled: { type: Boolean, default: false },
        status: {
          type: String,
          enum: ['not_configured', 'pending', 'training', 'ready', 'failed'],
          default: 'not_configured',
        },
        modelUrl: { type: String, default: '' },
        threshold: { type: Number, default: 0.5 },
      },
      smartFeatures: { type: Schema.Types.Mixed },
      deliveryEnabled: { type: Boolean, default: false },
      deliveryCharge: { type: Number, default: 0 },
      deliveryRadius: { type: Number, default: 5 },
      minOrderValue: { type: Number, default: 0 },
      deliveryAreaMode: { type: String, enum: ['radius', 'pincode'], default: 'radius' },
      serviceablePinCodes: [{
        pinCode: { type: String },
        deliveryCharge: { type: Number },
        label: { type: String },
      }],
      outsideRadiusPolicy: { type: String, enum: ['block', 'surcharge'], default: 'block' },
      outsideRadiusSurcharge: { type: Number },
      outsideRadiusMaxKm: { type: Number },
      deliveryBufferMinutes: { type: Number, default: 20 },
      minutesPerKm: { type: Number, default: 4 },
      /** Area name from pincode when kitchen location was set via pin code (for display) */
      kitchenLocationArea: { type: String },
      distanceProvider: { type: String, enum: ['mongodb', 'haversine', 'google'], default: 'mongodb' },
      currency: { type: String, default: 'INR' },
      timezone: { type: String, default: 'Asia/Kolkata' },
      printerType: { type: String, enum: ['none', 'agent', 'bluetooth', 'browser_print'], default: 'none' },
      /**
       * Thermal paper width in mm. Only two sizes exist in the market: 58mm
       * ("2 inch", 32 characters / 384 dots) and 80mm ("3 inch", 48 / 576).
       *
       * Defaults to 58 because that is what every receipt printed before this
       * setting existed — the layout was hardcoded to 32 columns. An 80mm store
       * was therefore printing at two-thirds width and wasting a third of its
       * paper; it was never broken, just cramped.
       *
       * Not auto-detected: ESC/POS has status commands, but most Bluetooth
       * thermal printers either do not implement the width query or the transport
       * is effectively write-only, so detection would silently guess wrong on
       * some hardware. The Settings screen offers a calibration test print
       * instead — a ruler line the owner prints once to see which size they have.
       */
      paperWidth: { type: Number, enum: [58, 80], default: 58 },
      printerUrl: { type: String },
      /** Raw ESC/POS over TCP (thermal LAN, port usually 9100) */
      lanPrinterIp: { type: String },
      lanPrinterPort: { type: Number, default: 9100 },
      gstRatePercent: { type: Number },
      avgDiningDurationMinutes: { type: Number, default: 45 },
      turnoverBufferMinutes: { type: Number, default: 5 },
      previousSystem: { type: String, default: null },
      requireTableOccupancy: { type: Boolean, default: false },
      /** 0 or unset = disabled. Minutes of no customer activity before auto-closing empty dine-in sessions */
      tableSessionIdleTimeoutMinutes: { type: Number, default: 0, min: 0, max: 1440 },
      roomServiceEnabled: { type: Boolean, default: false },
      /** When true, dine-in QR orders enter pending_approval status and require owner/manager accept before reaching kitchen */
      pwaOrderApproval: { type: Boolean, default: false },
      // Location check radius for customer-app orders (flags.pwaGeofence). An order
      // is refused only when the phone is provably outside: distance - GPS accuracy
      // > this. 150 m because indoor phone GPS is often 50-100 m off.
      pwaGeofenceMeters: { type: Number, default: 150, min: 30, max: 5000 },
      takeawayEnabled: { type: Boolean, default: false },
      avgPrepMinutes: { type: Number, default: 8 },
      upsell: {
        priorityItemIds: { type: [Schema.Types.ObjectId], default: undefined },
        /** Main switch — off = no upsell anywhere. See utils/upsellSurface.js. */
        enabled: { type: Boolean, default: false },
        /** Per-place switches under the main one; each only counts while `enabled` is on. */
        surfaces: {
          pwa: { type: Boolean, default: true },
          kiosk: { type: Boolean, default: true },
          fastPos: { type: Boolean, default: true },
          flashPos: { type: Boolean, default: true },
        },
        maxSuggestionsPerOrder: { type: Number, default: 2 },
        aggressiveness: { type: String, enum: ['subtle', 'moderate', 'active'], default: 'moderate' },
        excludedItemIds: { type: [Schema.Types.ObjectId], default: undefined },
        customPairings: {
          type: [{ triggerItemId: Schema.Types.ObjectId, suggestItemId: Schema.Types.ObjectId }],
          default: undefined,
        },
      },
      serviceSlots: {
        type: [
          {
            id: { type: String, required: true },
            name: { type: String, required: true },
            startTime: { type: String, required: true },
            endTime: { type: String, required: true },
          },
        ],
        default: undefined,
      },
      operatingHours: {
        type: [{
          dayOfWeek: { type: Number, min: 0, max: 6, required: true },
          opens: { type: String, required: true },
          closes: { type: String, required: true },
          closed: { type: Boolean, default: false },
        }],
        default: undefined,
      },
      businessDayStart: { type: String, default: '00:00' },
      /**
       * Public business page (<slug>.restrobomb.com) — what a payment gateway's
       * reviewer (Razorpay) checks before approving the store: contact details and
       * Terms / Privacy / Refund & Cancellation / Delivery policies. Every policy
       * left blank shows the standard wording (customer-pwa/src/pages/business/
       * policyTemplates.js), filled from the store's own name, address and GSTIN.
       * contactPhone blank = the owner phone already printed on every bill.
       */
      businessPage: {
        contactPhone: { type: String, default: '' },
        contactEmail: { type: String, default: '' },
        terms: { type: String, default: '' },
        privacy: { type: String, default: '' },
        refund: { type: String, default: '' },
        delivery: { type: String, default: '' },
      },
      whatsappOrderAlerts: { type: Boolean, default: false },
      whatsapp: {
        ebillEnabled: { type: Boolean, default: false },
        pulseEnabled: { type: Boolean, default: false },
        /**
         * Owner-customizable e-bill message wording. Empty string = use the
         * hardcoded default in ebillDelivery.js, so an owner who never touches
         * this sees no change. Placeholders substituted at send time: {name},
         * {invoiceNumber}, {total}, {link} (the uploaded invoice PDF's public URL).
         */
        ebillMessageTemplate: { type: String, default: '' },
        /** Same placeholders, used only during a new WhatsApp number's warm-up
         *  (safe-mode) window — see ebillDelivery.js's isSafeMode branch. */
        ebillSafeModeTemplate: { type: String, default: '' },
      },
      kitchen: {
        railModeEnabled: { type: Boolean, default: false },
        cafeMode: { type: Boolean, default: false },
        /**
         * Group identical items across open orders onto one card (four lattes made
         * together), or give every order its own ticket. Default true — that is what
         * every counter kitchen does today, so an unset value must not change a board.
         */
        batchItems: { type: Boolean, default: true },
        autoFireBufferMinutes: { type: Number, default: 3 },
        mode: { type: String, enum: ['kds', 'kot_only'], default: 'kds' },
        /**
         * Unified kitchen board (flags.unifiedKds) — spec 2026-10-07-unified-kds-design.
         * batchSameItems is a NEW field on purpose: the old batchItems defaults true
         * and is stored true on most stores, so reusing it would switch batching on
         * for everyone the day they move to the new board.
         */
        kds: {
          readyClearMinutes: { type: Number, default: 3, min: 1, max: 60 },
          batchSameItems: { type: Boolean, default: false },
          stationSplit: { type: Boolean, default: true },
          serveStep: { type: Boolean, default: false },
          // A solid ring around every unpaid ticket. No default, like ticketColors.
          unpaidRing: { type: Boolean },
          // Ticket colours by order type + a PAID / NOT PAID tag. No defaults on
          // purpose: a store that never set this has no ticketColors at all, and its
          // tickets look as they always did. client .../unified/ticketColors.js holds
          // the same names; change one, change the other.
          ticketColors: {
            enabled: { type: Boolean },
            dineIn: { type: String, enum: KDS_TICKET_COLORS },
            takeaway: { type: String, enum: KDS_TICKET_COLORS },
            counter: { type: String, enum: KDS_TICKET_COLORS },
            delivery: { type: String, enum: KDS_TICKET_COLORS },
            aggregator: { type: String, enum: KDS_TICKET_COLORS },
          },
        },
        stations: {
          type: [{
            name: { type: String, required: true },
            courseOrders: { type: [Number], default: [] },
            chefCount: { type: Number, default: 2, min: 1 },
            /**
             * KOT printer for this station (#30). Matches a key an agent registers
             * in printAgents[].printerKeys. Unset = this station's lines print on
             * the main kitchen ticket, which is also the fallback for any course
             * no station covers.
             */
            printerKey: { type: String, default: undefined },
            /**
             * The chefs actually on this station. `chefCount` above is a capacity
             * number used for ETA maths; this is identity — it is what lets Chotu
             * whisper a tandoor ticket to Ramesh rather than at a screen. Empty
             * means nothing routes for this station, which is the safe default
             * until the roster UI (S3) exists.
             */
            staffIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Staff' }], default: [] },
            /**
             * Whole menu categories this station cooks, by name. Courses are too
             * blunt on a real menu — nearly every cafe dish is course 5 — so this
             * is the layer that can tell a latte from a sandwich. Additive with
             * courseOrders: a station handles the union of what it claims.
             */
            categories: { type: [String], default: undefined },
            /** Individual dishes this station cooks, whatever their course or category. */
            menuItemIds: { type: [Schema.Types.ObjectId], default: undefined },
          }],
          default: undefined,
        },
      },
      kds: {
        mode: { type: String, enum: ['normal', 'smart'], default: 'normal' },
        targets: {
          prepMinutes: { type: Number, default: 15 },
          amberMin: { type: Number, default: 5 },
        },
        voice: {
          enabled: { type: Boolean, default: false },
          speaker: { type: String, enum: ['rohan', 'priya'], default: 'rohan' },
        },
      },
      /**
       * Service areas — the halls and counters an order can come from. An area
       * selects the BILL printer and the fallback KOT printer, so it sits at
       * settings level rather than under `kitchen`: it drives the counter as
       * much as the kitchen. Station routing is unaffected.
       */
      serviceAreas: {
        type: [{
          _id: false,
          /** Matches Table.floorOrWing for dine-in, offlineDevices[].areaName for counters. */
          name: { type: String, required: true },
          /** Unset = the global `bill` printer. */
          billPrinterKey: { type: String, default: undefined },
          /** Unset = the global `kot` printer. Lines no station claimed land here. */
          kotFallbackKey: { type: String, default: undefined },
          /**
           * Printers that take a FULL copy of every order from this area — the
           * hall's own counter and the main kitchen both want the whole ticket,
           * not the slice left after the stations took theirs. Station slips still
           * print alongside, so a farshan line appears twice on purpose. When this
           * is set the fallback ticket is suppressed: the copies already carry
           * every line, so the leftover slip would duplicate a duplicate.
           */
          kotCopyKeys: { type: [String], default: undefined },
        }],
        default: undefined,
      },
      kot: {
        enabled: { type: Boolean, default: true },
        printForTakeaway: { type: Boolean, default: true },
        /**
         * How the quantity prefix on a ticket line is punctuated.
         *
         *   x   — "2x Fulka Roti Ghee"   (default, every other outlet)
         *   dot — "2. Fulka Roti Ghee"   (Jalaram Kathiyawadi's house style)
         *
         * It is still the QUANTITY either way, not a line number, so on a dot
         * ticket the numbers repeat down the page — "1." appears against every
         * single-portion line. The owner asked for it in that knowledge.
         */
        qtyStyle: { type: String, enum: ['x', 'dot'], default: 'x' },
      },
      inventory: {
        // When true, a dish auto-flips to "unavailable" the moment any ingredient in its
        // recipe (or its stock-link) hits zero, and flips back when restocked. OFF by
        // default — availability stays manual unless the owner opts in from Settings.
        autoDisableOnZeroStock: { type: Boolean, default: false },
        // Whether GST paid on purchases is part of an ingredient's cost (spec
        // 2026-10-05 §5.4). True by default: most restaurants pay 5% GST on
        // sales without input tax credit, so GST on purchases is a real cost.
        purchaseGstInCost: { type: Boolean, default: true },
      },
      // Lucky bill: when enabled, every Nth settled bill is auto-discounted 100% (free).
      // `count` is a monotonic running tally; the Nth, 2Nth, … settle is the free one.
      luckyBill: {
        enabled: { type: Boolean, default: false },
        everyN: { type: Number, default: 90 },
        count: { type: Number, default: 0 },
      },
      orderingFlow: {
        mode: { type: String, enum: ['direct', 'guided'], default: 'direct' },
        decisionTree: {
          type: [{
            id: { type: String, required: true },
            question: { type: String, required: true },
            options: [{
              label: { type: String, required: true },
              nextNodeId: { type: String, default: null },
              categories: { type: [String], default: [] },
            }],
          }],
          default: undefined,
        },
      },
      guidedFlow: {
        enabled: { type: Boolean, default: false },
        rootChildren: { type: [String], default: undefined },
        nodes: {
          type: [{
            id: { type: String, required: true },
            label: { type: String, required: true },
            imageUrl: { type: String },
            children: { type: [String], default: undefined },
            menuItemIds: { type: [Schema.Types.ObjectId], default: undefined },
          }],
          default: undefined,
        },
      },
      fastPosFlow: {
        enabled: { type: Boolean, default: false },
        rootChildren: { type: [String], default: undefined },
        nodes: {
          type: [{
            id: { type: String, required: true },
            label: { type: String, required: true },
            imageUrl: { type: String },
            children: { type: [String], default: undefined },
            menuItemIds: { type: [Schema.Types.ObjectId], default: undefined },
          }],
          default: undefined,
        },
      },
      fastPos: {
        captureCustomer: { type: Boolean, default: true },
        /**
         * Split "punch" from "paid": a counter/takeaway order punches unpaid as
         * always; when the diner asks for the bill the cashier taps Send Bill
         * (prints it, stamps Order.billRequestedAt) and it moves to an
         * "awaiting payment" list on the Fast POS screen; Settle (existing
         * endpoint) then records how they paid. Off by default everywhere —
         * requested by, and first turned on for, Jalaram Kathiyawadi; any store
         * onboarded later can opt in the same way.
         */
        billOnRequest: { type: Boolean, default: false },
        /**
         * Which punch screen Flash POS renders for this store (#super-flash-pos).
         * 'standard' = today's OrderScreen (category tabs, "View cart" sheet on
         * mobile). 'super' = the single-scroll grid with an always-visible cart.
         * Independent of `fastOrderMode` below — this is a UI-paradigm choice,
         * not an order-type choice, and only means anything when fastOrderMode
         * is 'takeaway' (Flash POS already selected).
         */
        punchScreen: { type: String, enum: ['standard', 'super'], default: 'standard' },
        showImages: { type: Boolean, default: false },
        // Offers + promo-code block on the settle sheet — some counters don't
        // want cashiers seeing/choosing offers at settle time.
        showOffersOnSettle: { type: Boolean, default: true },
        // Spot-map timer: a table/takeaway older than this (minutes) shows red + blinks.
        // When the order's items have a prep-time estimate, allowed = prepMinutes + buffer;
        // otherwise allowed = tableTimeLimitMinutes.
        tableTimeLimitMinutes: { type: Number, default: 30, min: 1, max: 480 },
        prepBufferMinutes: { type: Number, default: 5, min: 0, max: 120 },
        /**
         * Who may ring an OPEN ITEM — a line with a typed name and typed price
         * and no menu item behind it.
         *
         * Deliberately narrower than the punch itself: requirePosPunch admits
         * supervisor, cashier and captain, and a type-your-own-price field is
         * how a POS gets robbed — ring ₹500 of food as "Misc 50" and pocket the
         * difference. Widening it is a decision an outlet makes knowingly.
         *
         * `default: undefined` rather than a role list: unset must stay unset so
         * the fallback stays in one place (order.controller.js reads
         * ['owner','manager'] when this is empty). A default here would be a
         * second source of truth, and the kind that silently widens access if it
         * ever drifts from the controller's.
         */
        openItemRoles: { type: [String], default: undefined },
      },
      /**
       * Who may approve a REFUND when voiding an item on an already-settled
       * (paid) order — as opposed to a plain void (e.g. a goodwill comp), which
       * any role that can reach the cancel endpoint may still do with just a
       * password. Same reasoning and same shape as fastPos.openItemRoles above:
       * `default: undefined` so unset stays unset and the fallback
       * (['owner','manager']) lives in exactly one place — voidOrderItem in
       * order.controller.js — never duplicated into a second source of truth
       * here.
       */
      refundApproval: {
        allowedRoles: { type: [String], default: undefined },
      },
      fastOrderMode: { type: String, enum: ['both', 'dine_in', 'takeaway'], default: 'both' },
      kiosk: {
        enabled: { type: Boolean, default: false },
        paymentMode: { type: String, enum: ['counter', 'self', 'both'], default: 'counter' },
        orderTypes: {
          dineIn: { type: Boolean, default: true },
          takeaway: { type: Boolean, default: true },
        },
        askName: { type: Boolean, default: true },
        askPhone: { type: Boolean, default: true },
        autoResetSeconds: { type: Number, default: 15, min: 5, max: 120 },
        exitPinHash: { type: String, default: null },
        brandColor: { type: String, default: null }, // hex e.g. "#e2571e" — attract bg + kiosk accents
        backgroundImageUrl: { type: String, default: null }, // attract-screen background graphic
      },
      serviceModel: {
        mode: { type: String, enum: ['table_service', 'counter_token', 'hybrid'], default: 'table_service' },
        seating: { type: String, enum: ['assigned', 'free'], default: 'assigned' },
        callBy: { type: String, enum: ['table', 'token'], default: 'table' },
        dineInLabel: { type: String, default: 'Dine-in' },
        defaultDashboard: { type: String, enum: ['tablemap', 'tokens', 'orders'], default: 'tablemap' },
      },
      // Self-order QR (printed QR → customer phone → counter route). Separate
      // from kiosk.paymentMode by design: a tablet kiosk and a customer's own
      // phone often want different rules. Default 'counter' = today's behavior.
      selfOrderQr: {
        paymentMode: { type: String, enum: ['counter', 'online', 'both'], default: 'counter' },
        // What the scanned self-order QR opens: 'standard' (PWA menu) or 'kiosk'
        // (branded kiosk-style UI, phone-adapted). Store-wide.
        experience: { type: String, enum: ['standard', 'kiosk'], default: 'standard' },
      },
      // Cash-register (drawer) open/close push reminders. On by default for outlets
      // using the register (shiftReports feature). Owner-toggleable.
      cashRegister: {
        remindersEnabled: { type: Boolean, default: true },
        // Close a drawer left open past the business-day boundary without anyone
        // tapping Close. Off by default: outlets may open before their day starts.
        autoDayClose: { type: Boolean, default: false },
        // Fixed change-money float kept in the till. Shown separately in the Cash-position
        // panel; NOT part of either running pool total (cash-in-hand / cash-in-bank). Owner-set once.
        fixedFloat: { type: Number, default: 0, min: 0 },
        // Which Quick-add buttons the drawer shows. pettyCash also hides the
        // in-modal petty toggle; salary adds a Salary / Wages shortcut.
        // enabled: false hides the whole Quick-add card (9 Teas, 2026-10-22).
        quickAdd: {
          enabled: { type: Boolean, default: true },
          pettyCash: { type: Boolean, default: true },
          salary: { type: Boolean, default: false },
        },
      },
      // Whether the Customer PWA asks for name + mobile while ordering.
      //   optional  — asks, customer may skip (current behaviour)
      //   mandatory — must enter name + a valid mobile before the order is placed
      pwaCustomerCapture: { type: String, enum: ['optional', 'mandatory'], default: 'optional' },
      frequentItemIds: { type: [Schema.Types.ObjectId], default: undefined },
      /** Short notice on customer menu (e.g. Ask Your Restaurant broadcast). Max 500 chars. */
      customerAnnouncement: { type: String, maxlength: 500, default: '' },
      aggregator: {
        autoAccept: { type: Boolean, default: false },
        ringSeconds: { type: Number, default: 80, min: 30, max: 120 },
        reescalateSeconds: { type: Number, default: 30 },
      },
      expenses: {
        approvalThreshold: { type: Number, default: 2000 },
      },
      loyalty: {
        enabled:             { type: Boolean, default: false },
        earnPointsPer100:    { type: Number, default: 0 },
        redeemValuePerPoint: { type: Number, default: 0 },
        minRedeemPoints:     { type: Number, default: 0 },
      },
      marketing: {
        googleReviewUrl: { type: String, default: '' },
        googlePlaceId: { type: String, default: '' },
        instagramHandle: { type: String, default: '' },
        followRewardEnabled: { type: Boolean, default: true },
        followRewardText: { type: String, default: '' },
        /** Days a follow-reward voucher stays valid. */
        followRewardExpiryDays: { type: Number, default: 30 },
        /** Owner's rough average bill per visit — powers the attribution ₹ estimate. */
        avgSpendPerVisit: { type: Number, default: 250 },
        /** Soft daily cap on "Post on Google" offers — velocity smoothing (marketing-kit spec, anti-spam). */
        dailyGoogleTarget: { type: Number, default: 8 },
        /** Hard daily cap on AI review generations (abuse control). */
        reviewDailyCap: { type: Number, default: 200 },
        /** Customer menu page look — owner-selectable (Settings) or set at onboarding. */
        menuTheme: { type: String, enum: ['lively', 'royal', 'fresh'], default: 'lively' },
        /** Brand accent hex (e.g. #E23744) tinting the chosen theme; empty = theme default. */
        menuAccent: { type: String, default: '' },
        todaySpecial: {
          text: { type: String, default: '' },
          updatedAt: { type: Date },
        },
        /** AI voice for owner reply drafts (and flavour of the customer shayari option). */
        aiPersona: { type: String, enum: ['standard', 'shayar', 'filmy', 'nawabi', 'tapori'], default: 'standard' },
        /** Scratch-card reward tiers — lucky/jackpot empty ⇒ plain single reward. */
        scratchTiers: {
          luckyText: { type: String, default: '' },
          jackpotText: { type: String, default: '' },
        },
        /**
         * Structured reward builder state per slot (main / lucky / jackpot) so the
         * Settings reward builder re-hydrates on reload. The customer-facing text
         * lives in followRewardText / scratchTiers.*Text; this only remembers HOW
         * the owner composed it (type + menu item + values). mode ∈
         * custom|free_item|percent|flat|bogo.
         */
        rewardBuild: {
          main:    { mode: { type: String, default: 'custom' }, itemId: { type: String, default: '' }, itemName: { type: String, default: '' }, amt: { type: String, default: '' }, minBill: { type: String, default: '' }, _id: false },
          lucky:   { mode: { type: String, default: 'custom' }, itemId: { type: String, default: '' }, itemName: { type: String, default: '' }, amt: { type: String, default: '' }, minBill: { type: String, default: '' }, _id: false },
          jackpot: { mode: { type: String, default: 'custom' }, itemId: { type: String, default: '' }, itemName: { type: String, default: '' }, amt: { type: String, default: '' }, minBill: { type: String, default: '' }, _id: false },
        },
        /**
         * Google Business Profile connection (owner OAuth). Only the refresh token
         * is kept, encrypted at rest; access tokens are minted on demand.
         */
        googleBusiness: {
          connected: { type: Boolean, default: false },
          refreshTokenEnc: { type: String, default: '' },
          scope: { type: String, default: '' },
          accountName: { type: String, default: '' },   // "accounts/123"
          locationName: { type: String, default: '' },  // "locations/456"
          locationTitle: { type: String, default: '' },
          connectedAt: { type: Date },
        },
        /** Owner WhatsApp broadcasts per calendar month. */
        broadcastMonthlyCap: { type: Number, default: 4 },
        winback: {
          enabled: { type: Boolean, default: false },
          days: { type: Number, default: 30 },
          offerText: { type: String, default: '' },
        },
        finderRestaurantId: { type: Schema.Types.ObjectId, ref: 'FinderRestaurant', default: null },
      },
      /** Sling AI assistant persona (name + gender) used by the brain's owner-facing consultant. */
      assistant: {
        name: { type: String, default: 'Sling', trim: true, maxlength: 40 },
        gender: { type: String, enum: ['male', 'female'], default: 'female' },
      },
      charges: {
        type: [{
          _id: false,
          name: { type: String, required: true },
          type: { type: String, enum: ['flat', 'percent', 'slab'], default: 'flat' },
          value: { type: Number, required: true },
          /**
           * type 'slab': a fixed amount picked by the item subtotal (Benne Podi's
           * packaging card, "1–100 → ₹10 … 901–2000 → ₹100"). Sorted by upTo;
           * see utils/presetCharges.js slabAmount. `value` is 0 for a slab.
           */
          slabs: {
            type: [{ _id: false, upTo: { type: Number, required: true }, amount: { type: Number, required: true } }],
            default: undefined,
          },
          autoApplyTo: { type: String, enum: ['none', 'takeaway', 'delivery', 'dine_in', 'all'], default: 'none' },
          enabled: { type: Boolean, default: true },
        }],
        default: [],
      },
      /**
       * Whether an order the CUSTOMER placed in the app also prints a bill.
       *
       * The kitchen ticket is the only thing most cafes want from an app order:
       * the customer already has the bill on their phone, and a second slip at
       * the counter is paper nobody collects. Off by default, so every outlet
       * keeps printing exactly what it prints today; La Tinns asked 2026-11-11.
       *
       * App orders only — intake self_qr / qr_dinein / online. A KIOSK order is
       * deliberately NOT covered: that customer is standing at the counter and
       * expects the slip in their hand.
       */
      /**
       * Whether a dish the outlet has switched OFF is still shown to customers.
       *
       * Default false keeps today's behaviour: the app lists it greyed out with
       * an "Unavailable" badge, so a regular knows the dish exists and is simply
       * sold out. A cafe with whole categories switched off wants the opposite —
       * La Tinns had five categories entirely unavailable (2026-11-13), which
       * read as a broken menu rather than a sold-out one.
       *
       * Applied server-side so every customer surface agrees at once: list,
       * search, category tabs, combo builder and the recommendations. A dish
       * nobody can see is also a dish nobody can order.
       *
       * Only `isAvailable === false` (switched off / sold out). A dish outside
       * its service slot still shows with its "from 8 AM" badge — that one is
       * about WHEN, and hiding it would just puzzle a customer at breakfast.
       */
      hideUnavailableOnApp: { type: Boolean, default: false },
      /**
       * Print a slip to the kitchen when a seating moves to another table.
       *
       * Off by default — an outlet that has never asked should not suddenly get
       * a new slip per transfer. It lists the dishes already ordered and says
       * plainly not to cook them again (buildEscPosTableTransfer).
       */
      printTableTransfer: { type: Boolean, default: false },
      billPrint: {
        skipForAppOrders: { type: Boolean, default: false },
      },
      billLayout: {
        showLogo: { type: Boolean, default: true },
        showGSTIN: { type: Boolean, default: true },
        showCustomerInfo: { type: Boolean, default: true },
        showCharges: { type: Boolean, default: true },
        showRoundOff: { type: Boolean, default: true },
        customFooter: { type: String, default: '' },
        businessName: { type: String, default: '' },
        addressLine: { type: String, default: '' },
        showUpiQr: { type: Boolean, default: true },
        /**
         * Which slip layout to print.
         *
         *   default — what every outlet has printed until now. Unchanged.
         *   classic — the layout Jalaram's owner asked us to match: a two-column
         *             Date/Cashier vs Dine-In/Bill-No meta block, bare amounts
         *             with no "Rs." prefix, CGST@2.5-style tax labels, a signed
         *             round-off and a rupee-symbol grand total.
         *
         * A template rather than a pile of booleans because the two differ in
         * STRUCTURE, not just in what is shown — and per-store because a bill is
         * customer-facing: no outlet should find its slip redesigned overnight
         * because another outlet asked for something.
         */
        template: { type: String, enum: ['default', 'classic'], default: 'default' },
      },
      /**
       * Owner's menu-category display order (#12). A list of category NAMES, not
       * numbers: categories are plain strings on MenuItem with no collection of
       * their own, so there is nothing to hang a sortOrder off. A name list also
       * degrades gracefully — rename or delete a category and it drops out of the
       * ordering instead of leaving a dangling index.
       *
       * Unset = alphabetical. Categories missing from the list sort alphabetically
       * after the arranged ones, so a newly added category appears predictably at
       * the bottom rather than in an arbitrary slot.
       */
      /**
       * Password gate on inventory edits (#5, Radhe Dessert).
       *
       * OFF by default — outlets that do not want the friction are unaffected,
       * and turning it on is an explicit decision.
       *
       * `mode` answers the question the request left open:
       *   account — staff re-enter their OWN login password. No new secret to
       *             distribute or rotate, and the audit trail already names them.
       *   pin     — a separate shared inventory PIN, for outlets where the person
       *             doing stock does not have their own login.
       *
       * `pinHash` is bcrypt, never the PIN itself. Enforcement lives in
       * requireInventoryUnlock middleware; the client prompt is only UX — a
       * client-side gate would be trivially bypassed by calling the API directly.
       */
      inventoryLock: {
        enabled: { type: Boolean, default: false },
        mode: { type: String, enum: ['account', 'pin'], default: 'account' },
        pinHash: { type: String, default: null },
        /** How long one unlock lasts before staff must re-authenticate. */
        ttlMinutes: { type: Number, default: 15, min: 1, max: 240 },
      },
      /**
       * Require a password before an order or a line can be cancelled.
       *
       * OFF by default — an outlet that has not asked keeps today's behaviour,
       * where any floor or billing role cancels freely. On, it narrows cancelling
       * to owner and manager AND demands that person's own account password every
       * single time. No grant, no window: see cancelLock.middleware.js for why.
       */
      cancelLock: {
        enabled: { type: Boolean, default: false },
      },
      categoryOrder: { type: [String], default: undefined },
      categoryColors: { type: Map, of: String, default: undefined },
      /**
       * Owner-chosen icon per menu category for the customer app's category row
       * (flags.categoryIcons). A list, not a Map: category names are free text,
       * and a Map key may not contain '.' or start with '$' ("St. Patrick").
       * `icon` is a key from utils/categoryIcons.js, never markup. Written only
       * by menu.controller.js setCategoryIcon, one category at a time. A
       * category with no row gets an icon guessed from its name.
       */
      categoryIcons: {
        type: [{ _id: false, category: { type: String }, icon: { type: String } }],
        default: undefined,
      },
      fastKeys: { type: Map, of: String, default: undefined },
      discounts: {
        type: [{
          _id: false,
          name: { type: String, required: true },
          type: { type: String, enum: ['flat', 'percent'], default: 'flat' },
          value: { type: Number, required: true },
          maxAmount: { type: Number },
          enabled: { type: Boolean, default: true },
        }],
        default: [],
      },
      /**
       * Restaurant-wide zone pricing markup table.
       * Shape: { [zoneName]: { type: 'percent' | 'flat', value: Number } }
       * Example: { ac: { type: 'percent', value: 10 }, nonac: { type: 'flat', value: 0 } }
       *
       * Stored as Schema.Types.Mixed (plain object) so callers can use dot-access:
       *   restaurant.settings.zonePricing?.ac  →  { type: 'percent', value: 10 }
       * A Mongoose Map would require .get('ac') everywhere — unnecessary friction for a small
       * known-key lookup that is read-heavy and write-rare.
       */
      zonePricing: { type: Schema.Types.Mixed, default: undefined },
      /** Per-type notification prefs (enabled/sound/volume/tone/reAlertMinutes). Defaults applied on read via mergeNotificationSettings(). */
      notifications: { type: Schema.Types.Mixed, default: {} },
      /**
       * The per-store A-vs-B switch. `enabled: false` means attendance is
       * manager-marked (project A) and the kiosk refuses to mark.
       *
       * fenceMeters is stored rather than hard-coded — not as a feature, but
       * because a store whose counter sits in a basement will need it changed
       * and a code deploy is the wrong tool for that.
       */
      hrSelfMarking: {
        enabled: { type: Boolean, default: false },
        // max mirrors HR_FENCE_MAX_METERS in restaurant.controller.js. Without
        // a maximum a fence of 50,000 m saves happily, and since the rule is
        // `distance - accuracy > fenceMeters`, that is a fence which accepts a
        // mark from the next town while still reading as switched on.
        fenceMeters: { type: Number, default: 10, min: 1, max: 200 },
        // Minutes after dutyStart before a staff-app mark counts as late.
        graceMinutes: { type: Number, default: 10, min: 0, max: 60 },
      },

      /**
       * Ops incentives: nothing before this date is ever judged. No default on
       * purpose - unset means "not started", and a default would materialise a
       * date on every restaurant.
       */
      opsIncentives: {
        judgeFrom: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
      },

      /**
       * C2's deduction rules (spec: 2026-09-18-hrms-payroll-run-design.md).
       *
       * A closed set of named knobs, not a rule list and not a condition
       * builder: adding a rule means shipping code, which is the trade taken
       * deliberately — a general DSL is where this feature reliably balloons
       * and no restaurant has asked for one.
       *
       * The defaults MIRROR `PAYROLL_RULE_DEFAULTS` in
       * services/payrollRules.service.js and must stay identical. They are
       * restated rather than imported because that module is pure and must
       * never be reachable from a mongoose file; the guard against drift is
       * payrollRules.endpoint.test.js, which asserts an unsaved restaurant
       * reads exactly the engine's defaults.
       *
       * Owner-only, through GET/PUT /:restaurantId/hr/payroll/rules. NOT
       * through PATCH /restaurants/me, which is owner-or-manager and whose
       * settings block has no whitelist — see the `delete incoming.payroll`
       * in restaurant.controller.js and payrollSettingsGuard.test.js.
       *
       * Wrapped in `type: { ... }, default: undefined` rather than left as a
       * bare nested object (contrast `hrSelfMarking` above): a bare nested
       * object's per-field defaults are materialised into the document the
       * moment ANY restaurant is created, before any owner ever visits the
       * rules screen — verified against this exact schema with mongodb-memory-
       * server. That would make `absenceDeduction` read back as `'full_day'`
       * on a restaurant that has never saved rules, which is indistinguishable
       * from a save the owner never made and breaks
       * payrollRules.endpoint.test.js's "a value outside the enum is refused
       * ... and nothing is written" case. `default: undefined` keeps the whole
       * object absent until `putRules` explicitly writes it — the same reason
       * `kitchen.stations` and `serviceAreas` above use `type: [...], default:
       * undefined` instead of a bare array. The per-field defaults below are
       * unchanged and still mirror `PAYROLL_RULE_DEFAULTS` exactly.
       *
       * `type: { ... }` also makes this an embedded SUBDOCUMENT under the
       * hood (`Restaurant.schema.path('settings.payroll').schema` exists),
       * which by default carries its own `_id`. `_id: false` turns that off:
       * without it, assigning a whole `settings.payroll` object literal (as
       * opposed to `putRules`'s dotted `$set`, which never touches `_id`)
       * bakes a spurious ObjectId into `settings.payroll._id` on save. No
       * code path does that today, but a seed script or import utility could.
       */
      payroll: {
        type: {
          lateGraceMinutes: { type: Number, default: 10, min: 0, max: 720 },
          latesPerDayCut: { type: Number, default: 3, min: 0, max: 31 },
          absenceDeduction: { type: String, enum: ['full_day', 'none'], default: 'full_day' },
          halfDayThresholdHours: { type: Number, default: 4, min: 0, max: 24 },
          overtimeMultiplier: { type: Number, default: 1.5, min: 0, max: 5 },
          paidLeavePerYear: { type: Number, default: 12, min: 0, max: 365 },
          leaveResetOn: {
            type: String,
            enum: ['financial_year', 'calendar_year', 'joining_anniversary'],
            default: 'financial_year',
          },
          monthlyDaysBasis: { type: String, enum: ['calendar', 'fixed_30'], default: 'calendar' },
          advanceRecoveryMode: { type: String, enum: ['full', 'capped_percent'], default: 'full' },
          advanceRecoveryMaxPercent: { type: Number, default: 50, min: 0, max: 100 },
        },
        default: undefined,
        _id: false,
      },
    },
    onboarding: {
      phase: {
        type: String,
        enum: ['identity', 'menu', 'launchpad', 'live'],
        default: 'identity',
      },
      source: { type: String, enum: ['self', 'admin_full', 'admin_quick'] },
      createdByAdmin: { type: Schema.Types.ObjectId, ref: 'Admin' },
      firstOwnerLoginAt: { type: Date },
      completedSteps: [{
        type: String,
        enum: ['restaurant', 'menu', 'tables', 'qr', 'address', 'printer', 'testOrder'],
      }],
      goLiveAt: { type: Date },
      growMissionsUnlocked: [{ type: String }],
      growMissionsCompleted: [{ type: String }],
    },
    complaintScore: { type: Number, default: 0 },
    warningCount: { type: Number, default: 0 },
    lastWarningAt: { type: Date },
    isSuspended: { type: Boolean, default: false },
    suspendedAt: { type: Date },
    digestLastText: { type: String },
    digestLastAt: { type: Date },
    digestLastBriefing: {
      observation: { type: String },
      analysis: { type: String },
      action: { type: String },
      expectedLift: { type: String },
    },
    /** YYYY-MM-DD (UTC calendar day) — last automated peak-prep WhatsApp (dedupe; see peakPrepAlert.service.js). */
    peakPrepWhatsAppSentYmd: { type: String, default: null },
    moodPresets: {
      generatedAt: { type: Date },
      presets: { type: Schema.Types.Mixed, default: {} },
    },
    paymentConfig: {
      onlinePaymentsEnabled: { type: Boolean, default: false },
      dineInPaymentMode: {
        type: String,
        enum: ['post_pay', 'pre_pay', 'both'],
        default: 'post_pay',
      },
      codEnabled: { type: Boolean, default: true },
      activeGateway: {
        type: String,
        enum: ['razorpay', 'cashfree', 'phonepe', 'paytm', null],
        default: null,
      },
      razorpay: {
        keyId: { type: String },
        keySecretEncrypted: { type: String },
        webhookSecretEncrypted: { type: String },
        /** @deprecated plaintext; read as a fallback only. New saves go to webhookSecretEncrypted. */
        webhookSecret: { type: String },
      },
      cashfree: {
        appId: { type: String },
        secretKeyEncrypted: { type: String },
      },
      phonepe: {
        // Standard Checkout v2 (OAuth). Salt-key fields removed — see
        // docs/superpowers/specs/2026-07-24-phonepe-v2-design.md.
        clientId: { type: String },
        clientSecretEncrypted: { type: String },
        clientVersion: { type: String },
      },
      paytm: {
        mid: { type: String },
        merchantKeyEncrypted: { type: String },
      },
      upiId: { type: String, default: '' },
      upiQrImageUrl: { type: String, default: '' },
    },
    lastInvoiceNumber: { type: Number, default: 0 },
    banners: {
      type: [
        {
          title: { type: String, default: '' },
          imageUrl: { type: String, required: true },
          link: { type: String, default: '' },
          startAt: { type: Date },
          endAt: { type: Date },
          sortOrder: { type: Number, default: 0 },
        },
      ],
      default: [],
    },
    /** Long-lived token for WebSocket print agent; owner regenerates from Settings.
     *  TODO(print-agent-v2): remove this field once all merchants have re-paired via printAgents[]. */
    printAgentToken: { type: String, default: null },
    /**
     * Multi-device print agents. Each paired device (Windows EXE or Android app) is one entry.
     * `printAgentToken` (single field above) is kept as a deprecated read-only fallback for one release.
     * Migration: server/src/scripts/migrate-print-agents.js
     *
     * Security note: `token` is stored as plaintext for v1 parity with the legacy `printAgentToken`
     * field. A future hardening pass should switch to SHA-256(token) at rest with raw token shown
     * only at pair-claim time (search for TODO(print-agent-v2) to find all touch points).
     */
    /**
     * Devices that may punch while offline, each with a short label (A, B, C…).
     *
     * This is an IDENTITY, not a reservation. It replaces NumberLease, which handed a
     * device a contiguous block of order/token/invoice numbers carved out of the live
     * counters — reserving 200 tokens advanced the day by 200, so the first real customer
     * was called #201. A label reserves nothing, never expires, and re-registering the
     * same deviceId returns the same letter.
     */
    offlineDevices: {
      type: [{
        _id: false,
        deviceId: { type: String, required: true },
        label: { type: String, required: true, maxlength: 4 },
        registeredAt: { type: Date, default: Date.now },
        lastSeenAt: { type: Date },
        /**
         * Which service area this POS device sells from. Counter orders carry no
         * table, so the device is the only thing that can say whether a sale was
         * rung at the Main counter or the Toy shop.
         */
        areaName: { type: String },
      }],
      default: [],
    },

    printAgents: {
      type: [{
        _id: false,
        token: { type: String, required: true },
        agentId: { type: String },
        deviceLabel: { type: String, maxlength: 80 },
        platform: { type: String, enum: ['windows', 'android'] },
        version: { type: String, maxlength: 64 },
        printerKeys: { type: [String], default: undefined },
        /**
         * True once the OWNER assigns this device's printer keys from the
         * dashboard. Agents report their keys on every connect and every build
         * currently hardcodes ['bill','kot'], so without this flag a reconnect
         * would wipe the assignment and collapse KOT routing back to one printer.
         */
        printerKeysManual: { type: Boolean, default: false },
        /**
         * This device's LAN IPv4 addresses, as it last reported them. Read by the
         * dashboard so a tablet can cache the hub's address while the network is
         * still up — see docs/superpowers/specs/2026-09-02-offline-hub-design.md §5.
         * Advisory only: an address here is where the agent WAS, not proof it is
         * reachable now, and DHCP can move it (see the printer-DHCP history).
         */
        lanAddresses: { type: [String], default: undefined },
        /**
         * The shop snapshot (menu, tables, staff roster) this device is currently
         * holding, and when it fetched it — reported on `agent:hello` (order.socket.js)
         * the same way `lanAddresses` is.
         *
         * The WRITE is not scoped to the designated hub: it lands on whichever
         * paired agent's own `printAgents.token` sent the hello, same as any other
         * agent:hello field. A print agent in the kitchen never actually gets handed
         * a snapshot to report (hubSnapshot.controller.js's `isDesignatedHub` sees to
         * that), but if the owner moves the hub role elsewhere, the demoted agent's
         * next hello reports `snapshotVersion: null` here — see
         * print-agent-desktop/src/hub/snapshotStore.js's `deleteSnapshot` and
         * lifecycle.js's role-lost handling — clearing the stale value rather than
         * leaving it to look current.
         *
         * Only the READ is scoped to the current hub: this is the ONLY channel that
         * reaches an owner reading Settings while still online (the hub's own
         * `/__hub` marker is same-origin only when the SPA is being SERVED by the
         * hub, which an HTTPS cloud session never is — mixed content), and
         * GET /restaurants/me/hub (hubDesignation.controller.js) reads it ONLY off
         * the entry matching `hub.agentId`, ignoring whatever any other paired
         * agent last reported.
         */
        snapshotVersion: { type: String, maxlength: 64 },
        snapshotAt: { type: Date },
        /**
         * The dashboard build this device holds on disk and can serve during an
         * outage — null when it holds none.
         *
         * Declared here deliberately: an undeclared subdocument field is dropped by
         * Mongoose on save WITHOUT an error, which is how a session `maxAmount` was
         * silently discarded and billed customers the wrong amount (fixed 2026-09-04,
         * same week). A field the agent reports but the schema does not know is a
         * field that never arrives.
         *
         * It exists because `snapshotVersion` alone made a broken hub look healthy: a
         * connected agent with a fresh snapshot and NO bundle cannot serve the
         * dashboard at all, which is the one thing a hub is for.
         */
        bundleVersion: { type: String, maxlength: 64 },
        /**
         * What this device is still holding in its own `oplog.jsonl`, as it last
         * reported on `agent:hello` — `undrainedOps` is orders not yet delivered to
         * the cloud, `deadLetteredOps` orders the cloud refused outright and that
         * will never drain on their own (print-agent-desktop/src/hub/opLog.js).
         *
         * Reported by EVERY paired agent and read back for EVERY agent, unlike
         * `snapshotVersion` whose read is scoped to the designated hub. That is
         * deliberate: the case this exists for is a machine that USED to be the hub.
         * If the owner moves the role while a shift's takings sit undrained, the old
         * counter PC is the one thing nobody is looking at, and scoping the read to
         * the current designation would hide exactly that.
         */
        undrainedOps: { type: Number, default: 0, min: 0 },
        deadLetteredOps: { type: Number, default: 0, min: 0 },
        lastSeenAt: { type: Date },
        createdAt: { type: Date, default: Date.now },
      }],
      default: [],
    },
    /**
     * Which paired agent acts as the shop's offline hub, and on what port.
     *
     * Exactly ONE, designated here rather than elected on the LAN. Two hubs would
     * mean two op-logs and a shop split in half at the end of the shift; the same
     * shape as the bug where five copies of the agent printed every ticket five
     * times. Designating from the cloud is authoritative, needs no LAN election
     * protocol, and matches how comparable products are configured at install.
     */
    hub: {
      agentId: { type: String, default: null },
      port: { type: Number, default: 7180, min: 1024, max: 65535 },
      designatedAt: { type: Date, default: null },
      /**
       * The machine that held the role immediately before this one, and when it
       * lost it.
       *
       * A demoted hub is usually still holding a shift. Its op-log is the only
       * copy of those punches — IndexedDB is per-origin, so the tablets that made
       * them cannot see them from the cloud — and hub-replay used to 403 the
       * moment the role moved, stranding real takings on a machine that had no
       * way to deliver them. These two fields let it keep draining for 24 hours
       * (HUB_DEMOTION_GRACE_MS, hubReplay.controller.js).
       *
       * This widens only WHICH AGENT MAY DELIVER. Every per-op check still runs —
       * the roster resolution in particular (hubActor.service.js), so a demoted
       * machine can deliver what it holds and nothing more. Deliberately NOT read
       * by `isDesignatedHub`: the snapshot carries password hashes and belongs to
       * the current hub alone.
       */
      previousAgentId: { type: String, default: null },
      demotedAt: { type: Date, default: null },
    },
    /**
     * Paired kitchen screens (Android TV). Deliberately NOT reused from printAgents[]:
     * the two kinds are listed, authorised and revoked differently, and printerKeys is
     * meaningless for a screen. Shapes mirror each other so one Settings component can
     * render both.
     *
     * Security note: token is plaintext for parity with printAgents[].token.
     * TODO(print-agent-v2): hash at rest alongside that migration.
     */
    kdsDevices: {
      type: [{
        _id: false,
        token: { type: String, required: true },
        // Required: the claim endpoint always supplies it and nothing else writes
        // kdsDevices. Without it, deviceAuth's req.user.id becomes 'kds:undefined'
        // and revocation (which $pulls by deviceId) can't target the row.
        deviceId: { type: String, required: true },
        deviceLabel: { type: String, maxlength: 80 },
        platform: { type: String, enum: ['android_tv'] },
        version: { type: String, maxlength: 64 },
        /**
         * What this screen shows. 'kitchen' is the board staff cook from;
         * 'pickup' is the customer-facing board of ready orders, for a self-serve
         * counter. Default 'kitchen' — every screen paired before this existed is
         * a kitchen board and must stay one.
         */
        screen: { type: String, enum: ['kitchen', 'pickup'], default: 'kitchen' },
        lastSeenAt: { type: Date },
        /**
         * What the screen last reported about itself on /kds/bootstrap (once a
         * minute). appVersion is null on the 1.0.0 Chrome-hosted app, which does
         * not identify itself. lostTaps counts presses the board saw start but
         * never complete (see client pressTracker.js) since lostTapsSince.
         */
        health: {
          appVersion: { type: String, maxlength: 32 },
          webView: { type: String, maxlength: 16 },
          lostTaps: { type: Number, default: 0 },
          // lostTaps split by why the press was lost (pressTracker.js). Their sum
          // can be below lostTaps: a pre-1.1-web client reports only a total.
          lostByReason: {
            replaced: { type: Number, default: 0 },
            moved: { type: Number, default: 0 },
            cancel: { type: Number, default: 0 },
          },
          lostTapsSince: { type: Date },
          reportedAt: { type: Date },
        },
        createdAt: { type: Date, default: Date.now },
      }],
      default: undefined,
    },
    /**
     * Paired HR self-marking kiosks — the shared counter tablets staff mark
     * themselves on. Mirrors kdsDevices field for field, and for the same
     * reason: the device is unattended between marks, so a 24h user JWT would
     * drop it out mid-service and someone would retype a password on a shared
     * screen.
     *
     * Security note: token is plaintext, parity with kdsDevices[].token.
     * TODO(print-agent-v2): hash at rest alongside that migration.
     */
    hrKiosks: {
      type: [{
        _id: false,
        token: { type: String, required: true },
        // Required for the same reason as kdsDevices.deviceId: revocation
        // $pulls by deviceId, and without it the row cannot be targeted.
        deviceId: { type: String, required: true },
        deviceLabel: { type: String, maxlength: 80 },
        lastSeenAt: { type: Date },
        createdAt: { type: Date, default: Date.now },
      }],
      default: undefined,
    },
    isTestStore: { type: Boolean, default: false },
    healthScore: { type: Number, default: null },
    healthScoreHistory: [{
      score: Number,
      date: String,
    }],
    activityTimeline: [{
      type: { type: String },
      description: { type: String },
      adminId: { type: Schema.Types.ObjectId },
      adminName: { type: String },
      timestamp: { type: Date, default: Date.now },
      details: { type: Schema.Types.Mixed },
    }],
    internalNotes: [{
      body: { type: String },
      addedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
      addedByName: { type: String },
      timestamp: { type: Date, default: Date.now },
    }],
    paymentStatus: {
      type: String,
      enum: ['current', 'overdue', 'grace'],
      default: 'current',
    },
    scheduledSuspensionAt: { type: Date },
    integrations: {
      dyno: {
        enabled: { type: Boolean, default: false },
        accessTokenEncrypted: { type: String },
        swiggyResId: { type: String },
        zomatoResId: { type: String },
        /** Token-in-path auth (Phase 1 rewrite, 2026-05-02 spec). */
        tokenSecret: { type: String },
        tokenIssuedAt: { type: Date },
        tokenLastUsedAt: { type: Date },
        /** Owner-toggled request flags — drive the GET polling responses. */
        requestOrderHistory: { type: Boolean, default: false },
        requestAllItems: { type: Boolean, default: false },
        swiggy: {
          connectedAt: { type: Date },
          pausedUntil: { type: Date },
          lastPolledAt: { type: Date },
          lastWebhookAt: { type: Date },
        },
        zomato: {
          connectedAt: { type: Date },
          pausedUntil: { type: Date },
          lastPolledAt: { type: Date },
          lastWebhookAt: { type: Date },
        },
      },
      whatsapp: {
        instanceKey: { type: String, default: '' },
      },
    },
    ownerLastLoginAt: { type: Date },
    /** Owner-dismissable banner flags (key → bool). false = show banner; true = dismissed; absent = never shown. */
    dismissedFlags: { type: Schema.Types.Mixed, default: undefined },
    flags: {
      /** Employee records + the daily attendance register (HRMS project A).
       *  Stacks ON TOP of the `hr` plan feature — a Growth+ store still sees
       *  nothing until this is switched on for it. New feature, ships dark,
       *  Sip & Kush first; see src/scripts/set-store-flag.js. */
      hrms: { type: Boolean, default: false },
      /**
       * #308: show a waiter / assistance call from the PWA on the spot map and
       * Fast POS. Off: `callStaff` stamps nothing, so turning it on later
       * starts clean instead of surfacing a call from three hours ago.
       */
      assistAlerts: { type: Boolean, default: false },
      /** Staff phone app: self attendance, Ops, leave/advance requests. Stacks on
       *  top of `hrms`. New feature, ships dark. */
      staffApp: { type: Boolean, default: false },
      // Recurring outlet bills (rent, electricity...) with reminders. Not plan-gated.
      utilityBills: { type: Boolean, default: false },
      unifiedInventory: { type: Boolean, default: false },
      unifiedInventoryPage: { type: Boolean, default: false },
      spotMapOrdering: { type: Boolean, default: false },
      // Spot-map tile vocabulary: Seated / Bill due / Bill asked / Bill printed
      // instead of one catch-all pending_bill. Default off.
      tableBillStates: { type: Boolean, default: false },
      /** Standalone /waitlist page. The queue UI has only ever lived inside Table
       *  map, which is hidden for cafe — so a cafe on Growth+ had the waitlist
       *  feature and no door to it. Off everywhere until switched on per outlet. */
      cafeWaitlist: { type: Boolean, default: false },
      /** Fast POS can ring a dish that is not on the menu — a typed name and a
       *  typed price. Off by default and owner/manager only: a free-text price
       *  field is the classic POS theft vector, so it is granted per store, never
       *  assumed. See docs/superpowers/specs/2026-08-22-open-items-design.md. */
      openItems: { type: Boolean, default: false },
      /** Live takeaway cards render BELOW the spot tiles instead of above them.
       *  Per-store: a table-led outlet wants the floor first and takeaway as a
       *  footnote, while a takeaway-led one wants the opposite, and there is no
       *  right answer to hardcode. */
      spotMapTakeawayBelow: { type: Boolean, default: false },
      /** A spot with a SHORT label of its own shows that label on its tile instead
       *  of its number — Jalaram's takeaway row reads P1..P10, not 61..70. Per
       *  store: 119 spots across 30 outlets already carry a label and most were
       *  never meant for the tile. SpotGrid also caps the length, so a long one
       *  ("Counter Pickup") can never break the tile even where this is on. */
      spotMapShortLabels: { type: Boolean, default: false },
      /** Bigger spot tiles on the grid — fewer per row, larger type. Jalaram's
       *  tablets fall under Tailwind's md breakpoint even in a 4-column layout,
       *  making each tile cramped; this drops mobile 4->3 cols and desktop/
       *  landscape 6->5, with type sized up to match. Per store: every other
       *  outlet's floor plan is tuned for the tile size it already has. */
      spotMapLargeTiles: { type: Boolean, default: false },
      /** Spot map groups tiles by `Table.floorOrWing` (named halls) instead of the
       *  AC/Non-AC pair. Per-store opt-in: four outlets already name their areas for
       *  printer routing, and switching them all over at once would rearrange a live
       *  floor plan nobody asked to have rearranged. */
      spotMapAreaSections: { type: Boolean, default: false },
      inventoryHome: { type: Boolean, default: false },
      /** Shows the POS ⇄ Pickup-board switch on the full-screen POS (/pos). Per-store opt-in. */
      pickupBoard: { type: Boolean, default: false },
      /** Extended "9 Teas-style" daily cash report: GRAND TOTAL SALE + Float-kept/Cash-to-bank. Per-store opt-in. */
      dailyReportBankOut: { type: Boolean, default: false },
      /**
       * Cash / UPI chips in Super Flash's cart footer. A chip ARMS a method and
       * the existing Pay button confirms — two taps for the common single-method
       * sale instead of four through SettleSheet. Pay with nothing armed still
       * opens the sheet, which remains the only route to split, discount, promo
       * code, UPI QR and customer capture. See client/.../spotmap/fastPay.js.
       */
      fastPayChips: { type: Boolean, default: false },
      /**
       * A "Best sellers" block above the first category in Super Flash's grid,
       * read from the `settings.frequentItemIds` the 00:30 cron already writes
       * (top 6 by quantity over 7 days). No new data and no owner setup; the
       * block hides itself below 3 live dishes. See spotmap/pinnedBestsellers.js.
       */
      pinnedBestsellers: { type: Boolean, default: false },
      /**
       * Flash + Super Flash POS: Super Flash's item rows become Flash POS's photo
       * tiles (bigger tap targets), and every successful punch on either screen
       * shows "Order punched" with the token to call out, plus a beep. See
       * client/.../spotmap/punchAck.jsx.
       */
      flashTilesPunchAck: { type: Boolean, default: false },
      /** Supplier credit (udhaar) dues, supplier payments and the purchase ledger.
       *  Spec: docs/superpowers/specs/2026-10-07-supplier-credit-and-purchase-ledger-design.md */
      supplierCredit: { type: Boolean, default: false },
      /** Cash envelope: cash moved out of the drawer at close waits here until
       *  deposited at the bank. Spec: docs/superpowers/specs/2026-10-07-cash-envelope-design.md */
      cashEnvelope: { type: Boolean, default: false },
      /** Cutover marker for the v2 inventory rewrite (Slice 2+). Set manually by a human after
       *  reading migrate-inventory-v2.js's report — the migration script itself never sets this.
       *  Its presence is also what migrate-inventory-v2.js's runMigration refuses to re-run against. */
      inventoryV2: { type: Boolean, default: false },
      /**
       * Station-wise KOT printer routing (#30). OFF everywhere by default: a store
       * without this prints the one kitchen ticket it always did, regardless of what
       * sits in settings.kitchen.stations[].printerKey. Being opt-in per store means
       * a stray printerKey can never quietly split a live kitchen's slips in two.
       */
      kotStationRouting: { type: Boolean, default: false },
      /**
       * Bills and the fallback KOT follow the area an order came from, instead of
       * the single global `bill` / `kot` pair. OFF everywhere: an outlet that has
       * not defined areas must print exactly what it prints today.
       */
      areaPrinterRouting: { type: Boolean, default: false },
      /** Shows the Smart Features settings screen. Off everywhere until piloted. */
      smartFeatures: { type: Boolean, default: false },
      /**
       * Surfaces running offers on the customer PWA's menu page, and narrows the
       * cart's "Available offers" list to the only two types it can honour
       * (percentage | fixed).
       *
       * OFF means today's behaviour exactly: the cart lists every live offer with
       * an Apply button — including combos, which are applied automatically at
       * checkout and whose manual application REJECTS the order when the cart is
       * incomplete, and price_overrides, which are already in the dish price and
       * so apply ₹0. Both traps stay until a store is opted in.
       */
      offersOnMenu: { type: Boolean, default: false },
      /**
       * Swiggy/Zomato row geometry on the customer menu: text left, a 96px image
       * right, and ADD riding on the image instead of costing its own row. Measured
       * on a 59-dish menu, a row goes from 260px (240px card + 20px gap) to 129px
       * with its own divider — 2.02x the dishes per screen, so a 375x667 phone
       * shows four instead of two. Dishes with size variants stop showing inline chips and hand the choice
       * to ItemDetailSheet, which is a real change to how those dishes are added —
       * hence the opt-in. AC/non-AC zone pricing is unaffected either way.
       */
      compactMenuRows: { type: Boolean, default: false },
      /**
       * Moves category navigation from the sticky top chip rail into the bottom bar,
       * beside Call waiter / Need assistance — a "Menu" button opening a sheet that
       * lists every category with its dish count. The chip rail sits at the furthest
       * point from the thumb on a tall phone and hides a dozen categories behind a
       * horizontal scroll. Independent of compactMenuRows so either can be rolled
       * back without the other.
       */
      categoryJumpBar: { type: Boolean, default: false },
      /**
       * Customer app shows each dish's allergens, "may contain" note and
       * nutrition (calories, protein ...) on the dish card and detail sheet,
       * and the dashboard dish form gets the allergen chips + nutrition fields.
       * Off: the public menu sends none of them and the form keeps its old
       * free-text allergens box.
       */
      allergensNutrition: { type: Boolean, default: false },
      /**
       * Customer app: the round-icon category row shows each category's FULL
       * name (two lines, every tile the same size) with a drawn icon the owner
       * can change from the dashboard Menu page. Off = today's row: emoji from a
       * word list and names cut at ~8 characters ("Break..."). Also gates
       * PUT /menu/category-icon (404 while off).
       */
      categoryIcons: { type: Boolean, default: false },
      /**
       * Customer app: a "confirm your order" sheet (table, items, sizes, total)
       * before an order is placed. 9 Teas #14, 2026-10-23. Off = one-tap ordering.
       */
      pwaOrderConfirm: { type: Boolean, default: false },
      /**
       * Hold the kiosk machine's screen on the kiosk: full screen on the first tap and
       * again on the next tap if someone leaves it, back button blocked, and only the
       * exit PIN leaves properly. OFF = the kiosk runs as a normal browser page. A web
       * page cannot stop Home or the app switcher; that needs a device-level lock.
       */
      kioskScreenLock: { type: Boolean, default: false },
      /**
       * Customer-app orders carry the phone's location; the server refuses one placed
       * provably outside settings.pwaGeofenceMeters of Restaurant.location and flags
       * one with no location ('no_location') for staff. Stops "photo of the table QR,
       * order from home" fakes. Skipped when the store has no location. 9 Teas #15.
       */
      pwaGeofence: { type: Boolean, default: false },
      /**
       * "Cash received" / "Return" on the settle sheet: the counter types the note
       * the customer handed over and the sheet shows what to hand back. La Tinns,
       * 2026-11-16 — they were doing ₹500 against a ₹493 bill in their heads.
       *
       * Purely a display aid. Nothing is stored and no figure the drawer, the
       * day's cash position or the bill depends on changes — tendered and change
       * net to exactly the bill amount. It is flag-gated anyway because it adds a
       * block to a settle sheet that 20-odd other outlets use every day.
       */
      cashTendered: { type: Boolean, default: false },
      /**
       * The kitchen-board changes that are visible without anyone opting in: the
       * Queue Board splitting on chef capacity, station tabs on the plain board,
       * and the Kitchen Stations editor outside rail mode. Each is small and
       * arguably corrective, but all three appear unasked-for on a store that was
       * never piloted — which is what this flag exists to prevent.
       *
       * NOT gated by this, deliberately: station filtering moved from a
       * client-side course match to the server resolver. Only a board that
       * already had station tabs can select one, so the outcome a user sees is
       * the same filter, more correctly applied — not a new feature appearing.
       */
      kitchenBoardV2: { type: Boolean, default: false },
      /**
       * Per-item dine-in / takeaway / delivery restrictions filter the staff POS
       * screens. Off means today's behaviour exactly, including SpotMap's
       * tap-to-flip on a takeaway-only dish.
       */
      menuServiceTypes: { type: Boolean, default: false },
      /**
       * Settling a takeaway or delivery order also closes it, so it leaves the
       * kitchen/pickup board instead of waiting for a Done tap that staff often
       * forget. OFF by default because it is only true where the money is taken
       * at pickup: at a prepay counter the bill is settled before the food is
       * made, and closing there would empty the board mid-cook. Direct counter
       * punches are never closed this way; dine-in is closed by markBillDone.
       */
      settleClosesOrder: { type: Boolean, default: false },
      posVoiceWakeWord: { type: Boolean, default: false },
      posVoiceBiometric: { type: Boolean, default: false },
      /**
       * The master switch for Chotu's voice. OFF means no voice anywhere for this
       * store: every voice route answers 403 (voiceSpine.middleware.js) and no mic
       * renders (client voiceGate.js), whatever the plan or settings say. ON also
       * arms the person-centric spine: per-staff sessions, directed whisper, the
       * dialog manager. With no station staffIds assigned nothing routes even
       * when it is on.
       */
      posVoiceSpine: { type: Boolean, default: false },
      /**
       * Chotu F3 (#172, contract C1): the captain's order draft lives on the
       * server and is spoken into through POST /pos/voice/turn, so it keeps
       * working with the phone locked. OFF everywhere — without it the device
       * keeps using /pos/voice/utterance and the screen-side cart, unchanged.
       */
      posVoiceServerDraft: { type: Boolean, default: false },
      /**
       * Chotu K1 (#174): keep a per-chef work queue — what each chef is cooking
       * now and what is waiting behind it — filled from punched orders. Needs
       * posVoiceSpine too (the spine picks the chef). OFF everywhere; nothing on
       * the launch path reads it.
       */
      posVoiceKitchenQueue: { type: Boolean, default: false },
      /**
       * Fail CLOSED when nobody is enrolled, instead of letting an unenrolled
       * voice through on L1 alone. For counters that trade from a roadside or a
       * crowded floor, where the mic hears strangers all day and the biometric
       * is the only thing between a passing conversation and the till. OFF by
       * default: elsewhere a new hire should be able to work on day one.
       */
      posVoiceRequireEnrollment: { type: Boolean, default: false },
      /**
       * F6 (#176): Chotu listens, without the wake word, between "table chalu
       * kar do" and the punch, and whispers menu suggestions for what the GUEST
       * asks. Guest speech is transcribed and discarded, never stored.
       *
       * Must NOT be on in a real service until the DPDP notice at the table
       * exists (a product decision). Deliberately absent from the superadmin
       * FLAG_WHITELIST: the only way on is scripts/enable-guest-assist.js, which
       * refuses any database but restrobomb_test.
       */
      posVoiceGuestAssist: { type: Boolean, default: false },
      /**
       * Android TV kitchen-screen pairing (Settings → Kitchen & printing →
       * Kitchen screens). OFF everywhere by default per the standing rollout
       * rule — new features ship flag-gated, Sip & Kush first. Gates both the
       * Settings section (client) and POST .../kds/pair/start (server); the
       * claim and revoke endpoints are deliberately NOT gated, so a screen
       * paired before the flag was turned off stays revocable.
       */
      tvKds: { type: Boolean, default: false },
      /**
       * One kitchen board for every store (spec 2026-10-07-unified-kds-design):
       * card per order, item taps, self-clearing Ready strip, options in
       * settings.kitchen.kds. OFF everywhere by default — Sip & Kush first.
       */
      unifiedKds: { type: Boolean, default: false },
      /**
       * The daily register (Slice 4 of the inventory v2 rewrite) ships DARK —
       * spec §5.3. A second gate on top of `inventoryV2`: purchase orders,
       * Suppliers and this register are enabled per outlet, because shipping
       * them on for everyone is exactly how a four-screen product grows back
       * into a twelve-tab one. Requires `inventoryV2` to also be on —
       * requireDailyRegisterV2 is mounted after requireInventoryV2 for that
       * reason, not enforced here.
       */
      dailyRegisterV2: { type: Boolean, default: false },
      /**
       * Purchase orders and suppliers on inventory v2 (Slice 6). They ship DARK,
       * per spec §5.3: market-buying outlets never raise a PO and should not see
       * the screen. Requires `inventoryV2`; requirePurchasingV2 is mounted after
       * requireInventoryV2 for that reason, and it is not enforced here.
       */
      purchasingV2: { type: Boolean, default: false },
      /**
       * Supplier bills on inventory v2 (spec 2026-10-05 §9): add/upload/post/void
       * bills, attach a bill on PO receive. Ships DARK. Requires inventoryV2;
       * requireSupplierBillsV2 is mounted after requireInventoryV2 for that reason.
       */
      supplierBillsV2: { type: Boolean, default: false },
      /** Operations processes: the Ops tab, its builder and daily runs. Per-store opt-in. */
      ops: { type: Boolean, default: false },
      /** Ops incentives and penalties: outcome ledger, rules, cases. Stacks on `ops`.
       *  Ships dark; flip per outlet with src/scripts/set-store-flag.js. */
      opsIncentives: { type: Boolean, default: false },
      /** The LAN hub (offline Phase 2). Off everywhere until switched on per outlet —
       *  see docs/superpowers/specs/2026-09-02-offline-hub-design.md §14. */
      offlineHub: { type: Boolean, default: false },
      /**
       * Chotu notes (Track B): the notebook, strips and WhatsApp notes. Ships DARK;
       * Sip & Kush first via set-store-flag.js. Whether a store gets light or full
       * comes from the `chotuFull` plan feature, not from this flag.
       */
      chotuNotes: { type: Boolean, default: false },
      /** Chotu WhatsApp full mode (B4.3): off = trial, owner's own summaries to the owner's own mobile only. */
      chotuWhatsappFull: { type: Boolean, default: false },
      /**
       * Failed-print alert banner + one-tap reprint. A failed agent ack (or a job
       * queued with no agent connected) raises `print:failed` to staff screens,
       * and /print-jobs/* lists, reprints and dismisses those jobs. OFF means no
       * new socket events, the endpoints answer 404, and no banner — printing
       * itself is identical either way. Plan: 2026-09-19-print-failure-alert.md.
       */
      printFailureAlerts: { type: Boolean, default: false },
    },
    // Per-staff/owner voice biometric enrollments (Sling voice L2 gate). `vector` is a
    // non-reversible speaker embedding (never raw audio); delivered to the client for
    // on-device cosine compare. Owner self-enroll first; staffId links a staff member.
    voiceEnrollments: [{
      label: { type: String, required: true },
      staffId: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
      vector: { type: [Number], required: true },
      dim: { type: Number, required: true },
      /**
       * Which audio channel this voiceprint was captured on ('sco16k', 'mic16k', …).
       *
       * Speaker verification fails on MISMATCH, not on bandwidth: a print taken on
       * a clean 16 kHz phone mic will false-reject when the same person is verified
       * over an 8 kHz Bluetooth SCO link. Recording the channel lets one person hold
       * a print per headset and be matched against the right one. 'unknown' is the
       * legacy value for prints captured before this existed.
       */
      channel: { type: String, default: 'unknown' },
      enrolledAt: { type: Date, default: Date.now },
    }],
    /**
     * Where Chotu speaks, per PERSON (the owner too — their id is the restaurant's,
     * which is why this lives here and not on Staff). Follows whoever logs in,
     * not the phone. auto = earpiece when one is linked, else the loudspeaker;
     * earpiece = private, the quiet call speaker when none is linked;
     * speaker = phone mic + loudspeaker even with a headset paired (solo counter).
     */
    voicePrefs: [{
      _id: false,
      staffId: { type: Schema.Types.ObjectId, required: true },
      output: { type: String, enum: ['auto', 'earpiece', 'speaker'], default: 'auto' },
    }],
    /**
     * Printer reroutes set from the failed-print banner (flags.printFailureAlerts):
     * while one is active (expiresAt > now), NEW jobs for `fromKey` are queued to
     * `toKey` instead (services/printRedirect.service.js, resolved in
     * queuePrintJob). One per fromKey, no chains, expires at the end of the
     * business day it was set in. Inert while the flag is off.
     */
    printRedirects: {
      type: [{
        _id: false,
        fromKey: { type: String, required: true },
        toKey: { type: String, required: true },
        setBy: { type: Schema.Types.ObjectId },
        setAt: { type: Date },
        expiresAt: { type: Date, required: true },
      }],
      default: [],
    },
    /** Compare-and-set counter for printRedirects: two tills changing reroutes at once cannot lose one. */
    printRedirectsRev: { type: Number, default: 0 },
    // Mutable de-dup state for cash-register open/close reminders — the business-day
    // key (YYYY-MM-DD) each reminder was last sent, so we push at most once per day.
    cashRegisterReminderState: {
      lastOpenDay: { type: String, default: null },
      lastCloseDay: { type: String, default: null },
    },
    connect: {
      enabled: { type: Boolean, default: false },
      posSource: { type: String, enum: ['petpooja', 'tmbill', 'dotpe', 'posist', 'ristro365', 'other'] },
      trial: {
        startedAt: Date,
        expiresAt: Date,
        graceUntil: Date,
        status: { type: String, enum: ['trial', 'grace', 'suspended', 'active', 'terminated'], default: 'trial' },
      },
      dpa: {
        acceptedAt: Date,
        version: String,
        acceptedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
        ipAddress: String,
      },
      minorAttestation: {
        acceptedAt: Date,
        version: String,
        acceptedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
      },
      primaryPhoneNumber: { type: String },
      lastImportAt: Date,
      totalRowsImported: { type: Number, default: 0 },
    },

    /** Paired Connect extension instances.
     *  TODO(connect-v2): tokens are stored plaintext to mirror the existing printAgents[] pattern.
     *  Plan: introduce `tokenHash: String` (sha256 of the token), index by hash, drop plaintext.
     *  Until then: never log this field, exclude from JSON serializers, and rotate on any leak signal. */
    connectAgents: [{
      token: { type: String, required: true },
      agentId: { type: String, required: true },
      platform: { type: String, enum: ['chrome', 'edge', 'firefox', 'safari'] },
      version: String,
      posSource: String,
      installedAt: Date,
      lastSeenAt: Date,
      userAgent: String,
    }],

    /** Per-key printer declarations (the "what" — keys + transport hint).
     *  Physical mapping (BT address, USB queue name, IP) lives only on the agent's local config.json — never sent to cloud. */
    printers: {
      type: Map,
      of: new Schema(
        {
          printerKey: { type: String, required: true },
          label: { type: String },
          transport: { type: String, enum: ['bluetooth', 'usb', 'lan'], required: true },
          enabled: { type: Boolean, default: true },
          createdAt: { type: Date, default: Date.now },
        },
        { _id: false }
      ),
      default: undefined,
    },
    /** Last-known state of the merchant's print agent (EXE or Android app). Updated on every agent:hello WS event.
     *  TODO(print-agent-v2): superseded by the per-entry lastSeenAt fields on Restaurant.printAgents[]. */
    printAgentStatus: {
      type: new Schema(
        {
          agentId: { type: String },
          version: { type: String },
          printerKeys: { type: [String], default: undefined },
          lastSeenAt: { type: Date },
        },
        { _id: false }
      ),
      default: undefined,
    },
  },
  { timestamps: true }
);

/** owner.email is optional; unique only among stores that have one. */
RestaurantSchema.index(
  { 'owner.email': 1 },
  // Named to match migrate-owner-email-index.js — Mongoose's default name
  // ('owner.email_1') made boot autoIndex fail with code 85 on migrated DBs.
  { unique: true, partialFilterExpression: { 'owner.email': { $type: 'string' } }, name: 'owner.email_partial_unique' }
);

/** Multikey index on printAgents[].token for fast socket-auth lookup.
 *  Sparse — only restaurants with paired devices are indexed. */
RestaurantSchema.index({ 'printAgents.token': 1 }, { sparse: true });

/** Unique multikey index on kdsDevices[].token — allowKdsDevice resolves this token
 *  to a tenant on every request a kitchen screen makes, so a collision (e.g. a
 *  restaurant doc cloned for a demo/chain-branch seed, carrying its kdsDevices
 *  along) would silently authenticate a TV in outlet A as outlet B. Unique turns
 *  that into a loud write-time failure instead. Mirrors connectAgents.token, the
 *  corrected precedent for this exact class of credential — NOT printAgents.token,
 *  which stayed non-unique for historical reasons.
 *  Sparse — only restaurants with paired screens are indexed. */
RestaurantSchema.index({ 'kdsDevices.token': 1 }, { unique: true, sparse: true });

/** Unique multikey index on hrKiosks[].token — requireHrKiosk resolves this token
 *  to a tenant on every mark, so a collision (e.g. a restaurant doc cloned for a
 *  chain-branch seed, carrying its hrKiosks along) would silently let a tablet in
 *  outlet A write attendance into outlet B. Same reasoning, same shape, as the
 *  kdsDevices.token index directly above. */
RestaurantSchema.index({ 'hrKiosks.token': 1 }, { unique: true, sparse: true });

/** Connect: unique multikey index on connectAgents[].token — collisions across tenants must fail loudly at write time. */
RestaurantSchema.index({ 'connectAgents.token': 1 }, { unique: true, sparse: true });

/** Connect: partial unique index on primary phone number — only when a trial has been started AND a phone is present.
 *  Note: cannot mix partialFilterExpression + sparse; partial filter alone provides sparse-like semantics.
 *  $type: 'string' guards against null phones colliding with each other (would otherwise create a first-writer-wins DoS). */
RestaurantSchema.index(
  { 'connect.primaryPhoneNumber': 1 },
  {
    name: 'connect_primaryPhone_partial',
    partialFilterExpression: {
      'connect.trial.startedAt': { $exists: true },
      'connect.primaryPhoneNumber': { $type: 'string' },
    },
    unique: true,
  }
);

/** Drop invalid / partial GeoJSON so inserts (e.g. superadmin create) do not fail on 2dsphere. */
RestaurantSchema.pre('validate', function clearInvalidLocation(next) {
  const loc = this.location;
  if (loc == null || typeof loc !== 'object') return next();
  const coords = loc.coordinates;
  const ok =
    Array.isArray(coords) &&
    coords.length >= 2 &&
    coords.slice(0, 2).every((n) => Number.isFinite(Number(n)));
  if (!ok) {
    this.set('location', undefined);
    return next();
  }
  if (!loc.type) loc.type = 'Point';
  next();
});

RestaurantSchema.index({ location: '2dsphere' }, { sparse: true });

// PERF-005: cached session / plan lookups (services/authCache.js) are invalidated on write.
RestaurantSchema.plugin(planCacheInvalidation);

export default mongoose.model('Restaurant', RestaurantSchema);
