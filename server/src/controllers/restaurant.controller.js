import { randomUUID } from 'crypto';
import { isStale, isOutdated } from '../utils/kdsScreenHealth.js';
import { isRestaurantOpen } from '../utils/operatingHours.js';
import { UPSELL_SURFACES } from '../utils/upsellSurface.js';
import mongoose from 'mongoose';
import Restaurant, { KDS_TICKET_COLORS } from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import MenuItem from '../models/MenuItem.js';
import PrintJob from '../models/PrintJob.js';
import { validateSlug } from '../utils/slug.js';
import { generateDeliveryQRPng } from '../services/qr.service.js';
import { hasPlanFeature, PLAN_FEATURES } from '../config/plans.js';
import { sendPushForMarketing, isPushConfigured, saveOwnerPushSubscription } from '../services/push.service.js';
import { encryptSecret } from '../services/payment.service.js';
import { validateTreeNodes } from '../utils/validateTreeNodes.js';
import { applyAutoAvailability, clearStockDisables } from '../services/stockMutator.service.js';
import { buildEscPosOrderReceipt, buildEscPosCalibration, queuePrintJob, PRINT_RESTAURANT_FIELDS } from '../services/printer.service.js';
import { buildEscPosKOTSample } from '../services/kot.service.js';
import { disconnectKdsDevice, disconnectPrintAgent } from '../sockets/order.socket.js';
import { sanitizePaymentConfig } from '../utils/paymentConfigSanitize.js';

const CATEGORY_COLOR_PALETTE = ['#ef4444','#3b82f6','#22c55e','#f59e0b','#8b5cf6','#ec4899','#14b8a6','#94a3b8'];

/** HR self-marking geofence bounds (models/Restaurant.js has the same max).
 *
 * The schema had `min: 1` and NO maximum, so a fence of 50,000 m would save —
 * and the rule is `distance - accuracy > fenceMeters`, so that is a fence
 * which accepts a mark from the next town while still reading as "on". A cap
 * is what keeps the control meaningful.
 *
 * 200 m: large enough for a basement counter, a mall unit or a hotel
 * compound, and comfortably below the spec §6 worked example that MUST stay
 * refused — 400 m away with ±20 m accuracy nets 380 m. */
const HR_FENCE_MAX_METERS = 200;
const HR_FENCE_DEFAULT_METERS = 10;
/** Staff-app lateness grace (models/Restaurant.js: min 0, max 60, default 10). Owner-only to change. */
const HR_GRACE_MAX_MINUTES = 60;
const HR_GRACE_DEFAULT_MINUTES = 10;

export async function getMe(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    let restaurant = await Restaurant.findById(restaurantId).select('-owner.passwordHash');
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    // Backfill: cloud kitchens must have deliveryEnabled (fix for existing restaurants)
    if (restaurant.segment === 'cloud_kitchen' && restaurant.settings?.deliveryEnabled !== true) {
      await Restaurant.findByIdAndUpdate(restaurantId, {
        $set: { 'settings.deliveryEnabled': true },
      });
      restaurant = await Restaurant.findById(restaurantId).select('-owner.passwordHash');
    }
    const out = restaurant.toObject();
    // `settings.payroll` decides every wage and has its own owner-only route
    // (`GET/PUT /:restaurantId/hr/payroll/rules`, see hr.routes.js). This
    // route (`/restaurants/me`) carries no `:restaurantId`, so `moduleForPath`
    // cannot resolve it to the `hr` module and no plan-feature tick reaches
    // it either — `requireRestaurantAuth` accepts any staff role. Stripping
    // it here is the only place that owner-only intent can be enforced for
    // this response. Fails CLOSED on a missing/unexpected role, same as
    // `staffEmployment.controller.js`'s `isOwner` check.
    const isOwner = req.user?.role === 'owner';
    if (!isOwner && out.settings) delete out.settings.payroll;
    // Gateway credentials are write-only: see sanitizePaymentConfig.
    if (out.paymentConfig) out.paymentConfig = sanitizePaymentConfig(out.paymentConfig);
    out.hasPrintAgentToken = !!out.printAgentToken;
    delete out.printAgentToken;
    // logoPrint is ~55 KB at stores with a receipt logo (base64 dataUrl + ESC/POS
    // bitmap), and every dashboard/POS load fetched it only to ignore it. Browser
    // print and the receipt designer fetch it from GET /me/logo-print instead.
    out.hasLogoPrint = !!out.logoPrint?.dataUrl;
    delete out.logoPrint;
    res.json(out);
  } catch (err) {
    next(err);
  }
}

export async function getLogoPrint(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const r = await Restaurant.findById(restaurantId).select('logoPrint').lean();
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    res.json({ logoPrint: r.logoPrint?.dataUrl ? r.logoPrint : null });
  } catch (err) {
    next(err);
  }
}

export async function updateOnboarding(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });

    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const { phase, completedStep, growMissionCompleted } = req.body;

    if (phase) {
      const validPhases = ['identity', 'menu', 'launchpad', 'live'];
      if (!validPhases.includes(phase)) {
        return res.status(400).json({ error: 'Invalid phase' });
      }
      restaurant.onboarding = restaurant.onboarding || {};
      restaurant.onboarding.phase = phase;
      if (phase === 'live') {
        restaurant.onboarding.goLiveAt = new Date();
      }
    }

    if (completedStep) {
      const validSteps = ['restaurant', 'menu', 'tables', 'qr', 'address', 'printer', 'testOrder'];
      restaurant.onboarding = restaurant.onboarding || {};
      const steps = restaurant.onboarding.completedSteps || [];
      if (validSteps.includes(completedStep) && !steps.includes(completedStep)) {
        steps.push(completedStep);
        restaurant.onboarding.completedSteps = steps;
      }
    }

    if (growMissionCompleted) {
      restaurant.onboarding = restaurant.onboarding || {};
      const done = restaurant.onboarding.growMissionsCompleted || [];
      if (!done.includes(growMissionCompleted)) {
        done.push(growMissionCompleted);
        restaurant.onboarding.growMissionsCompleted = done;
      }
    }

    await restaurant.save();
    res.json({ onboarding: restaurant.onboarding });
  } catch (err) {
    next(err);
  }
}

export async function patchMe(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const current = await Restaurant.findById(restaurantId).select('segment settings plan.tier paymentConfig').lean();
    if (!current) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const updates = {};
    if (req.body.name !== undefined) updates.name = req.body.name;
    if (req.body.logo !== undefined) updates.logo = req.body.logo;
    if (req.body.city !== undefined) updates.city = req.body.city;
    if (req.body.address !== undefined) updates.address = req.body.address;
    if (req.body.addressLine2 !== undefined) updates.addressLine2 = req.body.addressLine2;
    if (req.body.state !== undefined) updates.state = req.body.state;
    if (req.body.stateCode !== undefined) updates.stateCode = req.body.stateCode;
    if (req.body.pincode !== undefined) updates.pincode = req.body.pincode;
    if (req.body.location !== undefined) {
      const loc = req.body.location;
      if (loc && loc.type === 'Point' && Array.isArray(loc.coordinates) && loc.coordinates.length >= 2) {
        updates.location = { type: 'Point', coordinates: [Number(loc.coordinates[0]), Number(loc.coordinates[1])] };
      } else if (loc === null) {
        updates.location = null;
      }
    }
    if (req.body.gstin !== undefined) updates.gstin = req.body.gstin;
    if (req.body.legalName !== undefined) updates.legalName = req.body.legalName;
    if (req.body.owner && typeof req.body.owner === 'object') {
      const o = req.body.owner;
      if (o.email !== undefined) {
        const em = String(o.email).trim();
        if (em && !em.toLowerCase().includes('@placeholder.restrobomb.com')) {
          updates['owner.email'] = em;
        }
      }
    }
    if (req.body.slug !== undefined) {
      const raw = req.body.slug != null ? String(req.body.slug).trim() : '';
      // Empty string is ignored (never unset an existing slug); a real value must validate.
      if (raw) {
        const v = validateSlug(raw);
        if (!v.ok) return res.status(400).json({ error: v.error });
        const taken = await Restaurant.findOne({ slug: v.slug, _id: { $ne: restaurantId } })
          .select('_id').lean();
        if (taken) return res.status(409).json({ error: 'That link is already taken — please choose another.' });
        updates.slug = v.slug;
      }
    }
    const validSegments = ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel', 'other'];
    const segmentUnset = current.segment == null || current.segment === '';
    if (req.body.segment !== undefined && segmentUnset) {
      if (validSegments.includes(req.body.segment)) updates.segment = req.body.segment;
      else if (req.body.segment === null) updates.segment = null;
    }
    if (req.body.settings && typeof req.body.settings === 'object') {
      const incoming = { ...req.body.settings };
      // Custom wake-word configuration is owner-only.
if (incoming.customWakeWord !== undefined) {
  const existing = current.settings?.customWakeWord || {};
  const requested = incoming.customWakeWord || {};

  if (req.user?.role !== 'owner') {
    const changed =
      String(requested.phrase ?? existing.phrase ?? '').trim() !==
        String(existing.phrase ?? '').trim() ||
      Boolean(requested.enabled ?? existing.enabled) !==
        Boolean(existing.enabled);

    if (changed) {
      return res.status(403).json({
        error: 'Only the restaurant owner can configure the custom wake word.',
      });
    }

    delete incoming.customWakeWord;
  } else {
    const phrase = String(requested.phrase ?? existing.phrase ?? '').trim();
    const enabled = Boolean(requested.enabled ?? existing.enabled);
    const phraseChanged =
      phrase !== String(existing.phrase ?? '').trim();

    if (phrase.length > 40) {
      return res.status(400).json({
        error: 'Wake phrase must be 40 characters or fewer.',
      });
    }

    if (enabled && !phrase) {
  return res.status(400).json({
    error: 'Enter a wake phrase before enabling it.',
  });
}

    incoming.customWakeWord = {
      phrase,
      enabled,
      status: phraseChanged
        ? 'pending'
        : (existing.status || 'not_configured'),
      modelUrl: phraseChanged ? '' : (existing.modelUrl || ''),
      threshold: phraseChanged
        ? 0.5
        : (existing.threshold ?? 0.5),
    };
  }
}

      /**
       * Payroll rules are NOT editable here.
       *
       * This route is owner-or-manager and its settings block has no
       * whitelist — `updates.settings = { ...current.settings, ...incoming }`
       * below writes whatever arrives. `settings.payroll` decides what every
       * member of staff is paid and has its own owner-only endpoint
       * (`PUT /:restaurantId/hr/payroll/rules`), so accepting it here would
       * make that gate decorative. Dropped rather than refused: the settings
       * screen may legitimately echo a whole `settings` object back, and a
       * 403 on an unrelated save would be a bug of its own.
       */
      delete incoming.payroll;
      // Cash envelope's start/opening-balance/deposited-total now live on their
      // own CashEnvelope collection (see services/cashEnvelope), not here — so
      // this is defensive rather than load-bearing: the schema no longer has a
      // settings.cashEnvelope field for a stray/stale block to clobber, but a
      // settings screen resending the whole settings object should still never
      // see a field it posted silently reappear in the response as if saved.
      delete incoming.cashEnvelope;
      if (Array.isArray(incoming.charges)) {
        // A slab preset carries its own amounts; keep only numeric rows, sorted.
        const cleanSlabs = (rows) => (Array.isArray(rows) ? rows : [])
          .map((x) => ({ upTo: Number(x?.upTo), amount: Number(x?.amount) }))
          .filter((x) => Number.isFinite(x.upTo) && x.upTo > 0 && Number.isFinite(x.amount) && x.amount >= 0)
          .sort((a, b) => a.upTo - b.upTo);
        incoming.charges = incoming.charges
          .filter((c) => c && typeof c.name === 'string' && c.name.trim()
            && (['flat', 'percent'].includes(c.type) ? Number.isFinite(Number(c.value))
              : c.type === 'slab' && cleanSlabs(c.slabs).length > 0))
          .map((c) => ({
            name: c.name.trim(), type: c.type,
            value: c.type === 'slab' ? 0 : Number(c.value),
            ...(c.type === 'slab' ? { slabs: cleanSlabs(c.slabs) } : {}),
            autoApplyTo: ['none', 'takeaway', 'delivery', 'dine_in', 'all'].includes(c.autoApplyTo) ? c.autoApplyTo : 'none',
            enabled: c.enabled !== false,
          }));
      }
      if (Array.isArray(incoming.discounts)) {
        incoming.discounts = incoming.discounts
          .filter((d) => d && typeof d.name === 'string' && d.name.trim()
            && ['flat', 'percent'].includes(d.type) && Number.isFinite(Number(d.value)))
          .map((d) => ({
            name: d.name.trim(), type: d.type, value: Number(d.value),
            ...(Number.isFinite(Number(d.maxAmount)) && { maxAmount: Number(d.maxAmount) }),
            enabled: d.enabled !== false,
          }));
      }
      if (incoming.inventoryLock !== undefined) {
        const il = incoming.inventoryLock || {};
        const out = {};
        if (typeof il.enabled === 'boolean') out.enabled = il.enabled;
        if (il.mode === 'account' || il.mode === 'pin') out.mode = il.mode;
        if (il.ttlMinutes !== undefined) {
          const t = Number(il.ttlMinutes);
          if (!Number.isFinite(t) || t < 1 || t > 240) {
            return res.status(400).json({ error: 'ttlMinutes must be between 1 and 240' });
          }
          out.ttlMinutes = Math.round(t);
        }
        // A PIN arrives in plaintext once and is stored only as a bcrypt hash.
        // `pin: ''` clears it; the raw value is never persisted or echoed back.
        if (il.pin !== undefined) {
          const pin = String(il.pin);
          if (pin === '') {
            out.pinHash = null;
          } else if (!/^\d{4,8}$/.test(pin)) {
            return res.status(400).json({ error: 'PIN must be 4-8 digits' });
          } else {
            const { hashPassword } = await import('../services/auth.service.js');
            out.pinHash = await hashPassword(pin);
          }
        }
        const currentLock = current?.settings?.inventoryLock || {};
        const merged = { ...currentLock, ...out };
        // Refuse to arm PIN mode with no PIN — that would lock inventory behind a
        // secret nobody has, and only the API could recover it.
        if (merged.enabled && merged.mode === 'pin' && !merged.pinHash) {
          return res.status(400).json({ error: 'Set a PIN before enabling PIN mode' });
        }
        incoming.inventoryLock = merged;
      }
      if (incoming.categoryOrder !== undefined) {
        if (!Array.isArray(incoming.categoryOrder)) {
          return res.status(400).json({ error: 'categoryOrder must be an array of category names' });
        }
        // Names only, de-duped, trimmed. Capped so a malformed client cannot
        // write an unbounded array onto the restaurant document.
        incoming.categoryOrder = [...new Set(
          incoming.categoryOrder
            .filter((c) => typeof c === 'string' && c.trim())
            .map((c) => c.trim().slice(0, 80))
        )].slice(0, 200);
      }
      if (incoming.paperWidth !== undefined) {
        // Only two thermal sizes exist; anything else would produce a broken layout.
        const w = Number(incoming.paperWidth);
        if (w !== 58 && w !== 80) {
          return res.status(400).json({ error: 'paperWidth must be 58 or 80' });
        }
        incoming.paperWidth = w;
      }
      // This settings block has no whitelist (see the payroll note above), so a
      // non-boolean would reach mongoose and be CAST: the string "false" is
      // truthy and would switch dishes off the menu. Drop anything that is not
      // already a boolean rather than let that happen silently.
      if (incoming.hideUnavailableOnApp !== undefined
        && typeof incoming.hideUnavailableOnApp !== 'boolean') {
        delete incoming.hideUnavailableOnApp;
      }
      if (incoming.billPrint && typeof incoming.billPrint === 'object') {
        const out = {};
        if (typeof incoming.billPrint.skipForAppOrders === 'boolean') {
          out.skipForAppOrders = incoming.billPrint.skipForAppOrders;
        }
        incoming.billPrint = { ...(current?.settings?.billPrint || {}), ...out };
      }
      if (incoming.billLayout && typeof incoming.billLayout === 'object') {
        const bl = incoming.billLayout; const out = {};
        for (const k of ['showLogo', 'showGSTIN', 'showCustomerInfo', 'showCharges', 'showRoundOff']) {
          if (typeof bl[k] === 'boolean') out[k] = bl[k];
        }
        if (typeof bl.customFooter === 'string') out.customFooter = bl.customFooter.slice(0, 200);
        if (typeof bl.businessName === 'string') out.businessName = bl.businessName.slice(0, 120);
        if (typeof bl.addressLine === 'string') out.addressLine = bl.addressLine.slice(0, 120);
        if (typeof bl.showUpiQr === 'boolean') out.showUpiQr = bl.showUpiQr;
        incoming.billLayout = { ...(current?.settings?.billLayout || {}), ...out };
      }
      if (incoming.categoryColors && typeof incoming.categoryColors === 'object') {
        const cc = incoming.categoryColors;
        const filtered = {};
        for (const [key, val] of Object.entries(cc)) {
          if (typeof val === 'string' && CATEGORY_COLOR_PALETTE.includes(val)) {
            filtered[key] = val;
          }
        }
        incoming.categoryColors = Object.keys(filtered).length > 0 ? filtered : undefined;
      }
      if (incoming.fastKeys && typeof incoming.fastKeys === 'object') {
        const fk = incoming.fastKeys;
        const filtered = {};
        for (const [id, key] of Object.entries(fk)) {
          if (typeof id === 'string' && /^[0-9a-f]{24}$/.test(id) && typeof key === 'string' && key.length === 1 && /^[0-9a-zA-Z]$/.test(key)) {
            filtered[id] = key;
          }
        }
        incoming.fastKeys = Object.keys(filtered).length > 0 ? filtered : undefined;
      }
      if (incoming.fastOrderMode && !['both', 'dine_in', 'takeaway'].includes(incoming.fastOrderMode)) {
        delete incoming.fastOrderMode;
      }
      if (incoming.kitchen && typeof incoming.kitchen === 'object') {
        // Whitelist, merged onto what is already stored. It has to name EVERY key
        // the Kitchen settings screen sends: this once allowed `mode` alone, so
        // toggling Smart KOT Rail, editing the auto-fire buffer or building a
        // station all posted successfully and changed nothing — the incoming value
        // was dropped and the stored one echoed back. Turning the rail OFF failed
        // the same way, which is how it was noticed.
        const k = incoming.kitchen;
        const validKitchen = {};
        if (['kds', 'kot_only'].includes(k.mode)) validKitchen.mode = k.mode;
        if (typeof k.railModeEnabled === 'boolean') validKitchen.railModeEnabled = k.railModeEnabled;
        // Both are range-checked / sanitised further down, once merged.
        if (k.autoFireBufferMinutes !== undefined) validKitchen.autoFireBufferMinutes = k.autoFireBufferMinutes;
        if (Array.isArray(k.stations)) validKitchen.stations = k.stations;
        if (typeof k.batchItems === 'boolean') validKitchen.batchItems = k.batchItems;
        if (k.kds && typeof k.kds === 'object') {
          const cur = current?.settings?.kitchen?.kds || {};
          const kds = { ...cur };
          if (k.kds.readyClearMinutes !== undefined) {
            const n = Math.round(Number(k.kds.readyClearMinutes));
            if (!Number.isFinite(n) || n < 1 || n > 60) {
              return res.status(400).json({ error: 'Ready clears after must be 1 to 60 minutes' });
            }
            kds.readyClearMinutes = n;
          }
          for (const key of ['batchSameItems', 'stationSplit', 'serveStep', 'unpaidRing']) {
            if (typeof k.kds[key] === 'boolean') kds[key] = k.kds[key];
          }
          if (k.kds.ticketColors && typeof k.kds.ticketColors === 'object') {
            const colors = { ...(cur.ticketColors || {}) };
            if (typeof k.kds.ticketColors.enabled === 'boolean') colors.enabled = k.kds.ticketColors.enabled;
            for (const bucket of ['dineIn', 'takeaway', 'counter', 'delivery', 'aggregator']) {
              const name = k.kds.ticketColors[bucket];
              if (name === undefined) continue;
              if (!KDS_TICKET_COLORS.includes(name)) return res.status(400).json({ error: 'That ticket colour is not available' });
              colors[bucket] = name;
            }
            kds.ticketColors = colors;
          }
          validKitchen.kds = kds;
        }
        incoming.kitchen = { ...(current?.settings?.kitchen || {}), ...validKitchen };
      }
      if (incoming.upsell !== undefined) {
        // BUG-002: same shape of bug as kitchen above, same fix. Two screens save
        // this object — UpsellSection.jsx (enabled/aggressiveness/maxSuggestionsPerOrder/
        // excludedItemIds/customPairings) and UpsellConfig.jsx, the Waiter Upsell
        // priority-items picker, whose save sent ONLY `{ priorityItemIds }`. Before
        // this fix that request landed here as `incoming.upsell`, and the generic
        // shallow `updates.settings = {...current.settings, ...incoming}` below
        // replaced the ENTIRE upsell object with it — every save of priority items
        // silently reset enabled/aggressiveness/maxSuggestionsPerOrder/excludedItemIds/
        // customPairings to nothing, which is why "old" behaviour (upselling default
        // off) kept "applying" no matter what the owner had configured earlier.
        const u = incoming.upsell;
        if (u && typeof u === 'object' && !Array.isArray(u)) {
          const validUpsell = {};
          const asObjectIdList = (arr) => Array.isArray(arr)
            ? [...new Set(arr.map(String))].filter((id) => mongoose.Types.ObjectId.isValid(id))
            : undefined;
          if (typeof u.enabled === 'boolean') validUpsell.enabled = u.enabled;
          if (u.surfaces && typeof u.surfaces === 'object' && !Array.isArray(u.surfaces)) {
            const cur = current?.settings?.upsell?.surfaces || {};
            const surfaces = {};
            for (const k of UPSELL_SURFACES) {
              surfaces[k] = typeof u.surfaces[k] === 'boolean' ? u.surfaces[k] : cur[k] !== false;
            }
            validUpsell.surfaces = surfaces;
          }
          if (['subtle', 'moderate', 'active'].includes(u.aggressiveness)) validUpsell.aggressiveness = u.aggressiveness;
          if (u.maxSuggestionsPerOrder !== undefined) {
            const n = Number(u.maxSuggestionsPerOrder);
            if (Number.isFinite(n)) validUpsell.maxSuggestionsPerOrder = Math.max(1, Math.min(5, Math.round(n)));
          }
          if (u.priorityItemIds !== undefined) validUpsell.priorityItemIds = asObjectIdList(u.priorityItemIds);
          if (u.excludedItemIds !== undefined) validUpsell.excludedItemIds = asObjectIdList(u.excludedItemIds);
          if (u.customPairings !== undefined) {
            validUpsell.customPairings = Array.isArray(u.customPairings)
              ? u.customPairings
                  .filter((p) => p && mongoose.Types.ObjectId.isValid(p.triggerItemId) && mongoose.Types.ObjectId.isValid(p.suggestItemId))
                  .map((p) => ({ triggerItemId: String(p.triggerItemId), suggestItemId: String(p.suggestItemId) }))
              : undefined;
          }
          incoming.upsell = { ...(current?.settings?.upsell || {}), ...validUpsell };
        } else {
          delete incoming.upsell;
        }
      }
      if (incoming.businessPage !== undefined) {
        // Field-level merge (same reason as kitchen/upsell above). Strings only,
        // trimmed and capped — this text is published on a public page.
        const b = incoming.businessPage;
        if (b && typeof b === 'object' && !Array.isArray(b)) {
          const valid = {};
          const caps = { contactPhone: 20, contactEmail: 120, terms: 20000, privacy: 20000, refund: 20000, delivery: 20000 };
          for (const [k, max] of Object.entries(caps)) {
            if (typeof b[k] === 'string') valid[k] = b[k].trim().slice(0, max);
          }
          if (valid.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valid.contactEmail)) {
            return res.status(400).json({ error: 'Contact email does not look right' });
          }
          incoming.businessPage = { ...(current?.settings?.businessPage || {}), ...valid };
        } else {
          delete incoming.businessPage;
        }
      }
      if (incoming.smartFeatures !== undefined) {
        // Owner opt-outs, merged onto what is stored so switching one feature off
        // does not wipe the rest. Only known feature keys, only booleans, and never
        // the commercial limits — see getPlanFeatures() for why this can subtract
        // but never grant. Junk (a string, an array, null) leaves the map untouched.
        const sf = incoming.smartFeatures;
        if (sf && typeof sf === 'object' && !Array.isArray(sf)) {
          const featureKeys = Object.keys(PLAN_FEATURES.starter);
          const validSmart = {};
          for (const key of Object.keys(sf)) {
            if (!featureKeys.includes(key) || key === 'tableLimit' || key === 'orderLimit') continue;
            if (typeof sf[key] === 'boolean') validSmart[key] = sf[key];
          }
          incoming.smartFeatures = { ...(current?.settings?.smartFeatures || {}), ...validSmart };
        } else {
          delete incoming.smartFeatures;
        }
      }
      if (incoming.inventory && typeof incoming.inventory === 'object') {
        const validInv = {};
        if (typeof incoming.inventory.autoDisableOnZeroStock === 'boolean') {
          validInv.autoDisableOnZeroStock = incoming.inventory.autoDisableOnZeroStock;
        }
        incoming.inventory = { ...(current?.settings?.inventory || {}), ...validInv };
      }
      if (incoming.hrSelfMarking !== undefined) {
        // OWNER-ONLY, per field, and enforced here rather than on the route.
        //
        // PATCH /restaurants/me is owner-or-manager and carries every other
        // setting a manager legitimately edits, so a route-level
        // `requireOwner` would take those away too. The same shape
        // `upsertEmployment` uses for wages (staffEmployment.controller.js),
        // and for the same reason: the distinction is per-field, which a
        // route gate cannot make. A UI-only gate would be theatre — the
        // request is one curl away.
        //
        // The fence is the only thing standing between a mark and someone
        // marking from home; widening it is not an operational tweak.
        const hs = incoming.hrSelfMarking;
        const storedHr = current?.settings?.hrSelfMarking || {};
        const out = {};
        if (hs && typeof hs === 'object' && !Array.isArray(hs)) {
          if (typeof hs.enabled === 'boolean') out.enabled = hs.enabled;
          if (hs.fenceMeters !== undefined) {
            const n = Math.round(Number(hs.fenceMeters));
            if (!Number.isFinite(n) || n < 1 || n > HR_FENCE_MAX_METERS) {
              return res.status(400).json({
                error: `Geofence radius must be between 1 and ${HR_FENCE_MAX_METERS} metres`,
              });
            }
            // Only a CHANGE is owner-gated: the settings section sends both
            // fields together (patchMe merges `settings` shallowly), so a
            // manager flipping the enabled switch resends the stored radius
            // unchanged and must not be refused for it.
            const storedFence = storedHr.fenceMeters ?? HR_FENCE_DEFAULT_METERS;
            if (n !== storedFence && req.user?.role !== 'owner') {
              return res.status(403).json({ error: 'Only the owner can change the geofence radius' });
            }
            out.fenceMeters = n;
          }
          if (hs.graceMinutes !== undefined) {
            // Same shape as the fence: integers only (a fractional or junk value is
            // refused, not rounded), and only a CHANGE is owner-gated because the
            // section posts every field together.
            // Only a number or a numeric string reaches Number(): it would turn
            // true into 1, [10] into 10 and ' ' into 0.
            const v = hs.graceMinutes;
            const numeric = typeof v === 'number' || (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v));
            const g = numeric ? Number(v) : NaN;
            if (!Number.isInteger(g) || g < 0 || g > HR_GRACE_MAX_MINUTES) {
              return res.status(400).json({
                error: `Grace minutes must be a whole number between 0 and ${HR_GRACE_MAX_MINUTES}`,
              });
            }
            const storedGrace = storedHr.graceMinutes ?? HR_GRACE_DEFAULT_MINUTES;
            if (g !== storedGrace && req.user?.role !== 'owner') {
              return res.status(403).json({ error: 'Only the owner can change the grace minutes' });
            }
            out.graceMinutes = g;
          }
        }
        // Merged onto what is stored: `settings` itself is merged shallowly
        // below, so a save carrying one field would otherwise drop the other.
        incoming.hrSelfMarking = { ...storedHr, ...out };
      }
      if (incoming.cashRegister && typeof incoming.cashRegister === 'object') {
        const validCr = {};
        if (typeof incoming.cashRegister.remindersEnabled === 'boolean') {
          validCr.remindersEnabled = incoming.cashRegister.remindersEnabled;
        }
        if (typeof incoming.cashRegister.autoDayClose === 'boolean') {
          validCr.autoDayClose = incoming.cashRegister.autoDayClose;
        }
        incoming.cashRegister = { ...(current?.settings?.cashRegister || {}), ...validCr };
      }
      if (incoming.gstRatePercent !== undefined) {
        const n = Number(incoming.gstRatePercent);
        // 0 (or blank) turns GST off; clamp to a sane 0–28% range.
        incoming.gstRatePercent = Number.isFinite(n) && n > 0 ? Math.min(28, n) : 0;
      }
      if (incoming.serviceModel && typeof incoming.serviceModel === 'object') {
        const sm = incoming.serviceModel;
        const validSM = {};
        if (['assigned', 'free'].includes(sm.seating)) validSM.seating = sm.seating;
        if (['table', 'token'].includes(sm.callBy)) validSM.callBy = sm.callBy;
        if (typeof sm.dineInLabel === 'string') validSM.dineInLabel = sm.dineInLabel.trim().slice(0, 24);
        if (['tablemap', 'tokens', 'orders'].includes(sm.defaultDashboard)) validSM.defaultDashboard = sm.defaultDashboard;
        // `mode` is superadmin-only — deliberately not read here.
        incoming.serviceModel = { ...(current?.settings?.serviceModel || {}), ...validSM };
      }
      if (incoming.selfOrderQr && typeof incoming.selfOrderQr === 'object') {
        const validSO = {};
        if (['counter', 'online', 'both'].includes(incoming.selfOrderQr.paymentMode)) {
          validSO.paymentMode = incoming.selfOrderQr.paymentMode;
        }
        if (['standard', 'kiosk'].includes(incoming.selfOrderQr.experience)) {
          validSO.experience = incoming.selfOrderQr.experience;
        }
        incoming.selfOrderQr = { ...(current?.settings?.selfOrderQr || {}), ...validSO };
      }
      updates.settings = { ...(current?.settings || {}), ...incoming };
      if (updates.settings.deliveryEnabled === true && !hasPlanFeature(current, 'delivery')) {
        updates.settings.deliveryEnabled = false;
      }
      if (updates.settings.roomServiceEnabled === true && !hasPlanFeature(current, 'roomService')) {
        updates.settings.roomServiceEnabled = false;
      }
      if (updates.settings.tableSessionIdleTimeoutMinutes != null) {
        const n = Math.floor(Number(updates.settings.tableSessionIdleTimeoutMinutes)) || 0;
        updates.settings.tableSessionIdleTimeoutMinutes = Math.max(0, Math.min(1440, n));
      }
      if (updates.settings.kitchen && typeof updates.settings.kitchen === 'object') {
        const k = updates.settings.kitchen;
        if (Array.isArray(k.stations)) {
          const names = new Set();
          k.stations = k.stations.filter((s) => {
            if (!s.name || typeof s.name !== 'string') return false;
            const n = s.name.trim();
            if (names.has(n)) return false;
            names.add(n);
            s.name = n;
            s.chefCount = Math.max(1, Math.min(20, Number(s.chefCount) || 2));
            s.courseOrders = (Array.isArray(s.courseOrders) ? s.courseOrders : [])
              .map(Number).filter((v) => v >= 1 && v <= 5);
            // Categories and dishes the station also claims. A blank category would
            // match every line whose category is missing, and an unparseable id
            // throws on save and loses the owner's whole station edit — so both are
            // filtered rather than trusted.
            s.categories = [...new Set(
              (Array.isArray(s.categories) ? s.categories : [])
                .map((c) => (typeof c === 'string' ? c.trim().slice(0, 100) : ''))
                .filter(Boolean),
            )].slice(0, 100);
            s.menuItemIds = [...new Set(
              (Array.isArray(s.menuItemIds) ? s.menuItemIds : [])
                .map((m) => String(m ?? ''))
                .filter((m) => mongoose.isValidObjectId(m)),
            )].slice(0, 500);
            // KOT printer for this station (#30). Blank means "main kitchen ticket",
            // so it is dropped rather than stored as an empty string.
            const pk = typeof s.printerKey === 'string' ? s.printerKey.trim().slice(0, 40) : '';
            if (pk) s.printerKey = pk; else delete s.printerKey;
            return true;
          });
          // Issue #261: Validate assigned kitchen staff before saving stations.
          for (const station of k.stations) {
            if (station.staffIds === undefined) {
  const existingStations = current.settings?.kitchen?.stations || [];

  const existingStation = existingStations.find((existing) => {
    if (station._id && existing._id) {
      return String(station._id) === String(existing._id);
    }

    return existing.name === station.name;
  });

  station.staffIds = Array.isArray(existingStation?.staffIds)
    ? existingStation.staffIds.map(String)
    : [];
}

            if (!Array.isArray(station.staffIds)) {
              return res.status(400).json({
                error: 'Assigned chefs must be an array',
              });
            }

            const staffIds = station.staffIds.map(String);

            if (
              staffIds.some((id) => !mongoose.isValidObjectId(id)) ||
              new Set(staffIds).size !== staffIds.length
            ) {
              return res.status(400).json({
                error: 'Invalid or duplicate assigned chef ID',
              });
            }

            if (staffIds.length > station.chefCount) {
              return res.status(400).json({
                error: 'Assigned chefs cannot exceed station chef count',
              });
            }

            if (staffIds.length > 0) {
              const validStaff = await Staff.countDocuments({
                _id: { $in: staffIds },
                restaurantId,
                role: 'kitchen',
                isActive: true,
              });

              if (validStaff !== staffIds.length) {
                return res.status(400).json({
                  error: 'Assigned chefs must be active kitchen staff from this restaurant',
                });
              }
            }

            station.staffIds = staffIds;
          }

          if (k.stations.length === 0) {
            k.stations = undefined;
          }

        }
        k.autoFireBufferMinutes = Math.max(1, Math.min(15, Number(k.autoFireBufferMinutes) || 3));
      }
      if (Array.isArray(updates.settings.serviceAreas)) {
        const areaNames = new Set();
        updates.settings.serviceAreas = updates.settings.serviceAreas.filter((a) => {
          if (!a || typeof a.name !== 'string') return false;
          // Capped to match the POS-device endpoint, which slices areaName to 100
          // chars — an uncapped name here could never be assigned to a till.
          const n = a.name.trim().slice(0, 100);
          if (!n || areaNames.has(n)) return false;
          areaNames.add(n);
          a.name = n;
          // A blank key stored as '' looks like a routing target and addresses
          // nothing, so it is dropped exactly as stations[].printerKey is.
          for (const k of ['billPrinterKey', 'kotFallbackKey']) {
            const v = typeof a[k] === 'string' ? a[k].trim().slice(0, 40) : '';
            if (v) a[k] = v; else delete a[k];
          }
          // Full-copy printers for this area. Same key rules, deduped — two
          // identical keys would queue the same ticket twice on one printer.
          const copies = [...new Set(
            (Array.isArray(a.kotCopyKeys) ? a.kotCopyKeys : [])
              .map((k) => (typeof k === 'string' ? k.trim().slice(0, 40) : ''))
              .filter(Boolean),
          )].slice(0, 8);
          if (copies.length) a.kotCopyKeys = copies; else delete a.kotCopyKeys;
          return true;
        });
        if (updates.settings.serviceAreas.length === 0) updates.settings.serviceAreas = undefined;
      } else if (updates.settings.serviceAreas !== undefined) {
        updates.settings.serviceAreas = undefined;
      }
      if (updates.segment === 'cafe') {
        updates.settings.kitchen = updates.settings.kitchen || {};
        updates.settings.kitchen.cafeMode = true;
      }
      if (updates.segment === 'cloud_kitchen') {
        updates.settings.deliveryEnabled = true;
      }
    }
    if (updates.segment === 'cafe' && !updates.settings) {
      updates.settings = { ...(current?.settings || {}), kitchen: { ...(current?.settings?.kitchen || {}), cafeMode: true } };
    }
    if (updates.segment === 'cloud_kitchen' && !updates.settings) {
      updates.settings = { ...(current?.settings || {}), deliveryEnabled: true };
    }
    if (req.body.paymentConfig && typeof req.body.paymentConfig === 'object') {
      const incomingPaymentConfig = {};
      if (typeof req.body.paymentConfig.upiId === 'string') {
        incomingPaymentConfig.upiId = req.body.paymentConfig.upiId.trim();
      }
      if (typeof req.body.paymentConfig.upiQrImageUrl === 'string') {
        incomingPaymentConfig.upiQrImageUrl = req.body.paymentConfig.upiQrImageUrl.trim();
      }
      if (Object.keys(incomingPaymentConfig).length > 0) {
        // Dotted paths: never rewrite the whole subdocument from a stale read (that could
        // clobber a gateway secret saved a moment earlier).
        for (const [k, v] of Object.entries(incomingPaymentConfig)) updates[`paymentConfig.${k}`] = v;
      }
    }
    // Detect an auto-disable-on-zero-stock toggle so we can apply/clear it after saving.
    const prevAutoStock = current?.settings?.inventory?.autoDisableOnZeroStock === true;
    const nextAutoStock = updates.settings
      ? updates.settings?.inventory?.autoDisableOnZeroStock === true
      : prevAutoStock;

    const restaurant = await Restaurant.findByIdAndUpdate(
      restaurantId,
      { $set: updates },
      { new: true, runValidators: true }
    ).select('-owner.passwordHash');
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const patched = restaurant.toJSON();
    if (patched.paymentConfig) patched.paymentConfig = sanitizePaymentConfig(patched.paymentConfig);

    // Toggled ON  → apply current stock levels (disable anything already at zero).
    // Toggled OFF → clear stock-driven disables so no dish is left stuck unavailable.
    if (nextAutoStock !== prevAutoStock) {
      const run = nextAutoStock ? applyAutoAvailability : clearStockDisables;
      run(restaurantId).catch((e) =>
        console.error('[updateSettings] auto-availability transition failed:', e.message)
      );
    }

    res.json(patched);
  } catch (err) {
    next(err);
  }
}

export async function getDeliveryQR(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('slug').lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const size = ['small', 'medium', 'large'].includes(req.query.size) ? req.query.size : 'medium';
    const png = await generateDeliveryQRPng(restaurantId, restaurant?.slug, size);
    res.set('Content-Type', 'image/png');
    res.set('Content-Disposition', `inline; filename="delivery-qr-${size}.png"`);
    res.send(png);
  } catch (err) {
    next(err);
  }
}

export async function testPrint(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select(PRINT_RESTAURANT_FIELDS).lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const settings = restaurant.settings || {};
    if (!settings.printerType || settings.printerType === 'none') {
      return res.status(400).json({ error: 'Printing is disabled in Settings → Printer' });
    }

    const rawVariant = req.query?.type;
    const variant = ['kot', 'calibration'].includes(rawVariant) ? rawVariant : 'receipt';
    const buf = variant === 'calibration'
      ? buildEscPosCalibration(restaurant)
      : variant === 'kot'
      ? buildEscPosKOTSample(restaurant)
      : buildEscPosOrderReceipt(
          { orderNumber: 'TEST-0001', items: [{ name: 'Test Item', quantity: 1, price: 100 }], total: 100, createdAt: new Date() },
          restaurant
        );

    const label = variant === 'kot' ? 'Test KOT' : variant === 'calibration' ? 'Paper width check' : 'Test receipt';
    await queuePrintJob(restaurantId, buf, {
      type: variant === 'kot' ? 'kot' : 'receipt',
      printerKey: variant === 'kot' ? 'kot' : 'bill',
      label,
      // A test print is a diagnostic of THIS printer: never follow a reroute
      // (owner-approved 2026-09-19), or fixing the printer cannot be checked.
      skipRedirect: true,
    });
    console.log(`[test-print] Restaurant ${restaurantId} test ${variant} queued`);
    res.json({ success: true, message: `${label} sent` });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /restaurants/me/payment-config
 * Returns payment config for the owner dashboard. Secrets replaced with boolean flags.
 */
export async function getPaymentConfigOwner(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const restaurant = await Restaurant.findById(restaurantId).select('paymentConfig').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const pc = restaurant.paymentConfig || {};
    res.json({
      onlinePaymentsEnabled: pc.onlinePaymentsEnabled || false,
      dineInPaymentMode: pc.dineInPaymentMode || 'post_pay',
      codEnabled: pc.codEnabled !== false,
      activeGateway: pc.activeGateway || null,
      razorpay: {
        keyId: pc.razorpay?.keyId || '',
        keySecretSet: !!pc.razorpay?.keySecretEncrypted,
        webhookSecretSet: !!(pc.razorpay?.webhookSecretEncrypted || pc.razorpay?.webhookSecret),
      },
      cashfree: {
        appId: pc.cashfree?.appId || '',
        secretKeySet: !!pc.cashfree?.secretKeyEncrypted,
      },
      phonepe: {
        clientId: pc.phonepe?.clientId || '',
        clientVersion: pc.phonepe?.clientVersion || '',
        clientSecretSet: !!pc.phonepe?.clientSecretEncrypted,
      },
      paytm: {
        mid: pc.paytm?.mid || '',
        merchantKeySet: !!pc.paytm?.merchantKeyEncrypted,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /restaurants/me/payment-config
 * Updates payment config. Encrypts secrets before storing.
 */
export async function updatePaymentConfig(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });

    const body = req.body;
    const updates = {};
    const unsets = {};

    if (body.onlinePaymentsEnabled !== undefined) {
      updates['paymentConfig.onlinePaymentsEnabled'] = !!body.onlinePaymentsEnabled;
    }
    if (body.dineInPaymentMode !== undefined) {
      const valid = ['post_pay', 'pre_pay', 'both'];
      if (valid.includes(body.dineInPaymentMode)) {
        updates['paymentConfig.dineInPaymentMode'] = body.dineInPaymentMode;
      }
    }
    if (body.codEnabled !== undefined) {
      updates['paymentConfig.codEnabled'] = !!body.codEnabled;
    }
    if (body.activeGateway !== undefined) {
      const validGateways = ['razorpay', 'cashfree', 'phonepe', 'paytm', null];
      if (validGateways.includes(body.activeGateway)) {
        updates['paymentConfig.activeGateway'] = body.activeGateway;
      }
    }

    // Razorpay credentials
    if (body.razorpay) {
      if (body.razorpay.keyId !== undefined) {
        updates['paymentConfig.razorpay.keyId'] = body.razorpay.keyId || '';
      }
      if (body.razorpay.keySecret) {
        updates['paymentConfig.razorpay.keySecretEncrypted'] = encryptSecret(body.razorpay.keySecret);
      }
      if (typeof body.razorpay.webhookSecret === 'string' && body.razorpay.webhookSecret !== '') {
        // Not trimmed: whitespace would silently change the HMAC key and never match what the
        // owner pasted into Razorpay. Refuse it so they re-enter it cleanly.
        if (body.razorpay.webhookSecret !== body.razorpay.webhookSecret.trim()) {
          return res.status(400).json({ error: 'Webhook secret must not start or end with spaces' });
        }
        updates['paymentConfig.razorpay.webhookSecretEncrypted'] = encryptSecret(body.razorpay.webhookSecret);
        unsets['paymentConfig.razorpay.webhookSecret'] = '';
      }
    }

    // Cashfree credentials
    if (body.cashfree) {
      if (body.cashfree.appId !== undefined) {
        updates['paymentConfig.cashfree.appId'] = body.cashfree.appId || '';
      }
      if (body.cashfree.secretKey) {
        updates['paymentConfig.cashfree.secretKeyEncrypted'] = encryptSecret(body.cashfree.secretKey);
      }
    }

    // PhonePe credentials (Standard Checkout v2)
    if (body.phonepe) {
      if (body.phonepe.clientId !== undefined) {
        updates['paymentConfig.phonepe.clientId'] = body.phonepe.clientId || '';
      }
      if (body.phonepe.clientVersion !== undefined) {
        updates['paymentConfig.phonepe.clientVersion'] = body.phonepe.clientVersion || '1';
      }
      if (body.phonepe.clientSecret) {
        updates['paymentConfig.phonepe.clientSecretEncrypted'] = encryptSecret(body.phonepe.clientSecret);
      }
    }

    // Paytm credentials
    if (body.paytm) {
      if (body.paytm.mid !== undefined) {
        updates['paymentConfig.paytm.mid'] = body.paytm.mid || '';
      }
      if (body.paytm.merchantKey) {
        updates['paymentConfig.paytm.merchantKeyEncrypted'] = encryptSecret(body.paytm.merchantKey);
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }

    await Restaurant.updateOne({ _id: restaurantId }, { $set: updates, ...(Object.keys(unsets).length ? { $unset: unsets } : {}) });
    // Return updated config (call getPaymentConfigOwner logic)
    const restaurant = await Restaurant.findById(restaurantId).select('paymentConfig').lean();
    const pc = restaurant.paymentConfig || {};
    res.json({
      onlinePaymentsEnabled: pc.onlinePaymentsEnabled || false,
      dineInPaymentMode: pc.dineInPaymentMode || 'post_pay',
      codEnabled: pc.codEnabled !== false,
      activeGateway: pc.activeGateway || null,
      razorpay: {
        keyId: pc.razorpay?.keyId || '',
        keySecretSet: !!pc.razorpay?.keySecretEncrypted,
        webhookSecretSet: !!(pc.razorpay?.webhookSecretEncrypted || pc.razorpay?.webhookSecret),
      },
      cashfree: {
        appId: pc.cashfree?.appId || '',
        secretKeySet: !!pc.cashfree?.secretKeyEncrypted,
      },
      phonepe: {
        clientId: pc.phonepe?.clientId || '',
        clientVersion: pc.phonepe?.clientVersion || '',
        clientSecretSet: !!pc.phonepe?.clientSecretEncrypted,
      },
      paytm: {
        mid: pc.paytm?.mid || '',
        merchantKeySet: !!pc.paytm?.merchantKeyEncrypted,
      },
    });
  } catch (err) {
    next(err);
  }
}

/** POST /restaurants/me/push-subscription — save owner push for new-order notifications */
export async function saveOwnerPushSubscriptionHandler(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const subscription = req.body?.subscription;
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return res.status(400).json({ error: 'subscription object with endpoint and keys (p256dh, auth) required' });
    }
    if (!isPushConfigured()) return res.status(503).json({ error: 'Push notifications not configured' });
    await saveOwnerPushSubscription(restaurantId, req.user.id, subscription, req.user.role || null);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function sendMarketingPush(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const { title, body, targetUrl, segment } = req.body || {};
    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: 'title required' });
    }
    if (!isPushConfigured()) {
      return res.status(503).json({ error: 'Push notifications not configured' });
    }
    const opts = {};
    if (targetUrl && String(targetUrl).trim()) opts.targetUrl = String(targetUrl).trim();
    if (segment && ['all', 'active_7d', 'inactive_30d', 'veg_only', 'high_value'].includes(segment)) opts.segment = segment;
    await sendPushForMarketing(restaurantId, String(title).trim().slice(0, 100), (body && String(body).trim().slice(0, 200)) || '', opts);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getFrequentItems(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId).select('settings.frequentItemIds').lean();
    const ids = restaurant?.settings?.frequentItemIds || [];
    if (ids.length === 0) return res.json([]);
    const items = await MenuItem.find({ _id: { $in: ids }, restaurantId })
      // Everything a POS tile needs to be punched correctly, not just drawn.
      // The old six-field projection made a frequent item look unrestricted and
      // unpriced-by-channel: serviceTypes was absent, which reads as "sellable
      // everywhere", so a takeaway-only dish stayed on the strip in Dine-in, and
      // a channel-priced dish charged its base price whatever the mode.
      .select('_id name price category imageUrl isVeg serviceTypes priceVariants modifierGroups isAvailable takeawayOnly isCombo')
      .lean();
    res.json(items);
  } catch (err) {
    next(err);
  }
}

export async function getOrderingFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.orderingFlow')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(restaurant.settings?.orderingFlow || { mode: 'direct' });
  } catch (err) {
    next(err);
  }
}

export async function updateOrderingFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { mode, decisionTree } = req.body;

    if (mode && !['direct', 'guided'].includes(mode)) {
      return res.status(400).json({ error: 'mode must be "direct" or "guided"' });
    }

    if (mode === 'guided' && Array.isArray(decisionTree) && decisionTree.length > 0) {
      const categories = await MenuItem.distinct('category', { restaurantId, isAvailable: true });
      const catSet = new Set(categories);
      const nodeMap = new Map(decisionTree.map((n) => [n.id, n]));

      for (const node of decisionTree) {
        if (!node.id || !node.question || !Array.isArray(node.options) || node.options.length < 2) {
          return res.status(400).json({ error: `Question "${node.question || node.id}" must have at least 2 options` });
        }
        for (const opt of node.options) {
          if (!opt.label) return res.status(400).json({ error: 'Each option must have a label' });
          if (opt.nextNodeId && !nodeMap.has(opt.nextNodeId)) {
            return res.status(400).json({ error: `Option "${opt.label}" points to non-existent question "${opt.nextNodeId}"` });
          }
          if (!opt.nextNodeId && (!opt.categories || opt.categories.length === 0)) {
            return res.status(400).json({ error: `Option "${opt.label}" must lead to a question or show categories` });
          }
          if (opt.categories) {
            for (const cat of opt.categories) {
              if (!catSet.has(cat)) {
                return res.status(400).json({ error: `Category "${cat}" not found in your menu` });
              }
            }
          }
        }
      }

      const reachable = new Set();
      const stack = [decisionTree[0].id];
      let depth = 0;
      const depthMap = new Map([[decisionTree[0].id, 0]]);
      while (stack.length > 0) {
        const nodeId = stack.pop();
        if (reachable.has(nodeId)) continue;
        reachable.add(nodeId);
        const node = nodeMap.get(nodeId);
        if (!node) continue;
        const d = depthMap.get(nodeId) || 0;
        if (d > 5) return res.status(400).json({ error: 'Decision tree exceeds 5 levels deep' });
        for (const opt of node.options) {
          if (opt.nextNodeId && !reachable.has(opt.nextNodeId)) {
            depthMap.set(opt.nextNodeId, d + 1);
            stack.push(opt.nextNodeId);
          }
        }
      }

      const orphans = decisionTree.filter((n) => !reachable.has(n.id));
      if (orphans.length > 0) {
        return res.status(400).json({ error: `Unreachable questions: ${orphans.map((n) => n.question || n.id).join(', ')}` });
      }
    }

    await Restaurant.findByIdAndUpdate(restaurantId, {
      $set: {
        'settings.orderingFlow.mode': mode || 'direct',
        ...(decisionTree && { 'settings.orderingFlow.decisionTree': decisionTree }),
      },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getGuidedFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.guidedFlow')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(restaurant.settings?.guidedFlow || { enabled: false });
  } catch (err) {
    next(err);
  }
}

export async function updateGuidedFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { enabled, rootChildren, nodes } = req.body;
    const nodesArr = Array.isArray(nodes) ? nodes : [];
    const rootsArr = Array.isArray(rootChildren) ? rootChildren : [];

    if (enabled === true) {
      if (nodesArr.length === 0 || rootsArr.length === 0) {
        return res.status(400).json({
          error: 'When enabling guided flow, provide a non-empty tree (rootChildren and nodes)',
        });
      }
      const result = await validateTreeNodes(nodesArr, rootsArr, restaurantId);
      if (!result.valid) return res.status(400).json({ error: result.error });
    }

    await Restaurant.findByIdAndUpdate(restaurantId, {
      $set: {
        'settings.guidedFlow.enabled': enabled === true,
        'settings.guidedFlow.rootChildren': rootsArr,
        'settings.guidedFlow.nodes': nodesArr,
      },
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function getFastPosFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.fastPosFlow')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(restaurant.settings?.fastPosFlow || { enabled: false });
  } catch (err) {
    next(err);
  }
}

export async function updateFastPosFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { enabled, rootChildren, nodes } = req.body;
    const nodesArr = Array.isArray(nodes) ? nodes : [];
    const rootsArr = Array.isArray(rootChildren) ? rootChildren : [];

    if (enabled === true) {
      if (nodesArr.length === 0 || rootsArr.length === 0) {
        return res.status(400).json({
          error: 'When enabling fast POS flow, provide a non-empty tree (rootChildren and nodes)',
        });
      }
      const result = await validateTreeNodes(nodesArr, rootsArr, restaurantId);
      if (!result.valid) return res.status(400).json({ error: result.error });
    }

    await Restaurant.findByIdAndUpdate(restaurantId, {
      $set: {
        'settings.fastPosFlow.enabled': enabled === true,
        'settings.fastPosFlow.rootChildren': rootsArr,
        'settings.fastPosFlow.nodes': nodesArr,
      },
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/me/print-agent-token — UUID for Socket.IO print agent (regenerate invalidates old).
 * TODO(print-agent-v2): deprecate in favor of POST /print-agent/pair/start (returns short code + QR).
 */
export async function generatePrintAgentToken(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(403).json({ error: 'Forbidden' });
    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    restaurant.printAgentToken = randomUUID();
    await restaurant.save();
    res.json({ token: restaurant.printAgentToken });
  } catch (err) {
    next(err);
  }
}

const AGENT_STALE_MS = 90 * 1000;

/** PATCH /api/v1/restaurants/me/dismissed-flags — auth: requireOwner.
 *  Body: { <flagKey>: true|false, ... } — only boolean values are persisted. */
export async function updateDismissedFlags(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const updates = {};
    for (const [k, v] of Object.entries(req.body || {})) {
      if (typeof v === 'boolean') updates[`dismissedFlags.${k}`] = v;
    }
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'No flags provided' });
    await Restaurant.updateOne({ _id: restaurantId }, { $set: updates });
    res.json({ ok: true });
  } catch (err) { next(err); }
}

/** GET /api/v1/restaurants/me/print-agent/status — auth: requireOwner */
export async function getPrintAgentStatus(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const r = await Restaurant.findById(restaurantId)
      .select('printAgents printAgentStatus hub flags.offlineHub')
      .lean();
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });

    const now = Date.now();
    const hubAgentId = r.hub?.agentId || null;
    const hubEnabled = r.flags?.offlineHub === true;
    const arrayAgents = (r.printAgents || []).map((a) => {
      const connected = !!(a.lastSeenAt && now - new Date(a.lastSeenAt).getTime() < AGENT_STALE_MS);
      const isHub = !!(hubAgentId && a.agentId === hubAgentId);
      return {
        agentId: a.agentId || null,
        deviceLabel: a.deviceLabel || null,
        platform: a.platform || null,
        version: a.version || null,
        printerKeys: a.printerKeys || [],
        lanAddresses: a.lanAddresses || [],
        lastSeenAt: a.lastSeenAt || null,
        connected,
        // --- offline-hub readiness -------------------------------------------
        // A hub needs BOTH halves to be of any use in a power cut: the dashboard
        // build to serve (bundleVersion) and the shop's data to serve it with
        // (snapshotVersion). Reporting them separately, rather than one boolean,
        // is deliberate — "which half is missing" is the question worth answering,
        // and a single flag would have hidden it just as thoroughly as having
        // nothing did.
        isHub,
        bundleVersion: a.bundleVersion || null,
        snapshotVersion: a.snapshotVersion || null,
        snapshotAt: a.snapshotAt || null,
        undrainedOps: a.undrainedOps || 0,
        // Only meaningful for the designated hub; null elsewhere so the UI never
        // shows a readiness verdict about a plain print agent, which has no bundle
        // and is not supposed to have one.
        hubReady: isHub ? !!(hubEnabled && connected && a.bundleVersion && a.snapshotVersion) : null,
      };
    });

    // Legacy single-field fallback: if no printAgents[] entries but the legacy
    // printAgentStatus subdoc has data, surface it as a single "legacy" agent.
    const legacy = r.printAgentStatus;
    if (arrayAgents.length === 0 && legacy?.lastSeenAt) {
      arrayAgents.push({
        agentId: legacy.agentId || null,
        deviceLabel: 'Legacy EXE',
        platform: 'windows',
        version: legacy.version || null,
        printerKeys: legacy.printerKeys || [],
        lastSeenAt: legacy.lastSeenAt,
        connected: !!(legacy.lastSeenAt && now - new Date(legacy.lastSeenAt).getTime() < AGENT_STALE_MS),
      });
    }

    res.json({
      agents: arrayAgents,
      anyConnected: arrayAgents.some((a) => a.connected),
      totalAgents: arrayAgents.length,
      hub: {
        enabled: hubEnabled,
        agentId: hubAgentId,
        // The one line worth reading: is this shop actually covered for a power cut?
        ready: arrayAgents.some((a) => a.hubReady === true),
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/v1/restaurants/me/print-agent/:agentId
 * Auth: requireOwner
 * Removes a paired device entry from Restaurant.printAgents[] AND drops its
 * live socket immediately.
 *
 * `$pull` alone only closes the HTTP half of this: an already-connected
 * agent keeps its socket and keeps receiving (and printing) every
 * `print:job` broadcast for the restaurant until it happens to reconnect on
 * its own, which a working agent process never does — a re-paired or
 * replaced device would otherwise silently keep printing every ticket twice
 * alongside its replacement. `findOneAndUpdate` with the default `new: false`
 * hands back the pre-update document, so the token is read before the row
 * disappears; `disconnectPrintAgent` then drops exactly that agent's socket,
 * scoped by token so revoking one device never touches another agent paired
 * for the same restaurant.
 */
export async function revokePrintAgent(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const { agentId } = req.params;
    const before = await Restaurant.findOneAndUpdate(
      { _id: restaurantId, 'printAgents.agentId': agentId },
      { $pull: { printAgents: { agentId } } },
      { projection: { printAgents: 1 } },
    ).lean();
    if (!before) return res.status(404).json({ error: 'Agent not found' });
    const removed = (before.printAgents ?? []).find((a) => a.agentId === agentId);
    if (removed?.token) await disconnectPrintAgent(restaurantId, removed.token);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/v1/restaurants/me/kds-devices — auth: requireOwnerOrManager.
 * Paired kitchen screens with liveness.
 *
 * `kdsDevices` has no schema default — a restaurant that never paired a screen
 * has it as `undefined`, not `[]`. That's the very first thing every owner
 * sees, so the `?? []` below is load-bearing, not decoration.
 */
export async function getKdsDevices(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const r = await Restaurant.findById(restaurantId).select('kdsDevices settings.operatingHours settings.timezone').lean();
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    const now = Date.now();
    const latestVersion = process.env.PRINT_AGENT_KDS_VERSION || '0.0.0';
    const devices = (r.kdsDevices ?? []).map((d) => ({
      deviceId: d.deviceId,
      deviceLabel: d.deviceLabel || 'Kitchen screen',
      version: d.version || null,
      // Defaulted here too: a row paired before the field existed is a kitchen board.
      screen: d.screen === 'pickup' ? 'pickup' : 'kitchen',
      lastSeenAt: d.lastSeenAt || null,
      connected: !!d.lastSeenAt && now - new Date(d.lastSeenAt).getTime() < AGENT_STALE_MS,
      stale: isStale(d.lastSeenAt, now),
      // A 1.0.0 (Chrome-hosted) screen reports no appVersion; fall back to the
      // version it paired with so it is still asked to update.
      outdated: isOutdated(d.health?.appVersion || d.version, latestVersion),
      // The query is lean, so nothing is materialised here; the guard is for rows
      // whose health subdoc is missing, empty, or partial (e.g. only lostTaps from a
      // write that predates appVersion). No report yet means null.
      health: (d.health?.reportedAt || d.health?.appVersion) ? {
        appVersion: d.health.appVersion || null, webView: d.health.webView || null,
        lostTaps: d.health.lostTaps || 0,
        lostByReason: {
          replaced: d.health.lostByReason?.replaced || 0,
          moved: d.health.lostByReason?.moved || 0,
          cancel: d.health.lostByReason?.cancel || 0,
        },
        reportedAt: d.health.reportedAt || null,
      } : null,
    }));
    res.json({ devices, total: devices.length, storeOpen: isRestaurantOpen(r), latestVersion });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/v1/restaurants/me/kds-devices/:deviceId — auth: requireOwnerOrManager.
 * Body: { screen: 'kitchen' | 'pickup' }
 *
 * Which board a paired screen renders. Set after pairing rather than during it, so
 * the pairing flow and its session state machine are untouched — a screen is
 * claimed the same way it always was, then pointed at a board.
 */
export async function updateKdsDevice(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const { deviceId } = req.params;
    const { screen } = req.body || {};
    if (!['kitchen', 'pickup'].includes(screen)) {
      return res.status(400).json({ error: "screen must be 'kitchen' or 'pickup'" });
    }
    const result = await Restaurant.updateOne(
      { _id: restaurantId, 'kdsDevices.deviceId': deviceId },
      { $set: { 'kdsDevices.$.screen': screen } },
    );
    if (!result.matchedCount) return res.status(404).json({ error: 'Device not found' });
    res.json({ ok: true, deviceId, screen });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/v1/restaurants/me/kds-devices/:deviceId — auth: requireOwnerOrManager.
 * Removes the paired screen AND drops its live socket immediately.
 *
 * `$pull` alone only closes the HTTP half of this: a screen with an open
 * socket keeps receiving the live feed until something drops it, and a TV
 * powered on in a kitchen never reconnects on its own to pick up the refusal.
 * `findOneAndUpdate` with the default `new: false` hands back the pre-update
 * document, so the token is read before the row disappears; `disconnectKdsDevice`
 * then drops exactly that screen's socket, scoped by token so revoking one
 * screen never touches another one paired in the same kitchen.
 */
export async function revokeKdsDevice(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const { deviceId } = req.params;
    const before = await Restaurant.findOneAndUpdate(
      { _id: restaurantId, 'kdsDevices.deviceId': deviceId },
      { $pull: { kdsDevices: { deviceId } } },
      { projection: { kdsDevices: 1 } },
    ).lean();
    if (!before) return res.status(404).json({ error: 'Device not found' });
    const removed = (before.kdsDevices ?? []).find((d) => d.deviceId === deviceId);
    if (removed?.token) await disconnectKdsDevice(restaurantId, removed.token);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/v1/restaurants/me/settings/assistant — auth: requireOwner.
 *  Body: { name?, gender? } — sets the Sling AI assistant persona (name/gender). */
export async function updateAssistantSettings(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { name, gender } = req.body || {};
    const set = {};
    if (name !== undefined) set['settings.assistant.name'] = String(name).trim().slice(0, 40) || 'Sling';
    if (gender !== undefined) {
      if (!['male', 'female'].includes(gender)) return res.status(400).json({ error: "gender must be 'male' or 'female'" });
      set['settings.assistant.gender'] = gender;
    }
    if (!Object.keys(set).length) return res.status(400).json({ error: 'name or gender required' });
    await Restaurant.updateOne({ _id: restaurantId }, { $set: set });
    const doc = await Restaurant.findById(restaurantId).select('settings.assistant').lean();
    res.json({ assistant: doc?.settings?.assistant });
  } catch (err) { next(err); }
}


/**
 * PUT /restaurants/me/logo — store the restaurant logo and its print derivatives.
 *
 * The browser does the image work (canvas → resize → threshold → pack 1-bit rows)
 * because canvas already decodes every format the owner might upload, and thermal
 * output is 1-bit anyway. That keeps a native image dependency (sharp/canvas) out
 * of the server for one small feature, and lets the owner preview the harsh
 * monochrome result before committing to it.
 *
 * Validation is strict on purpose: `escpos` is handed to a printer via GS v 0, and
 * a raster whose byte count disagrees with its declared width/height makes the
 * printer consume the rest of the receipt as pixel data — every bill after it comes
 * out shredded. Reject here rather than in a shop.
 *
 * Sending `{ dataUrl: null }` clears the logo.
 */
export async function uploadLogo(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { dataUrl, escpos, width, height } = req.body || {};

    // Clear.
    if (!dataUrl) {
      await Restaurant.updateOne(
        { _id: restaurantId },
        { $unset: { logo: '', logoPrint: '' } }
      );
      return res.json({ logo: null, logoPrint: null });
    }

    if (typeof dataUrl !== 'string' || !/^data:image\/(png|jpeg|webp);base64,/.test(dataUrl)) {
      return res.status(400).json({ error: 'logo must be a PNG, JPEG or WebP data URL' });
    }

    const w = Number(width) | 0;
    const h = Number(height) | 0;
    if (w <= 0 || h <= 0 || w % 8 !== 0) {
      return res.status(400).json({ error: 'width must be a positive multiple of 8, height must be positive' });
    }
    if (typeof escpos !== 'string' || !escpos) {
      return res.status(400).json({ error: 'escpos raster is required' });
    }

    let raster;
    try {
      raster = Buffer.from(escpos, 'base64');
    } catch (_) {
      return res.status(400).json({ error: 'escpos must be base64' });
    }
    const expected = (w / 8) * h;
    if (raster.length !== expected) {
      return res.status(400).json({
        error: `escpos raster is ${raster.length} bytes but ${w}x${h} needs exactly ${expected}`,
      });
    }

    // Best-effort upload of the display copy to object storage. The bill itself only
    // needs logoPrint, so a storage outage must not block saving the logo.
    let logoUrl = null;
    try {
      const { putPublicObject, getObjectStorage } = await import('../services/storage.service.js');
      if (getObjectStorage().mode !== 'none') {
        const [, mime, b64] = dataUrl.match(/^data:(image\/[a-z]+);base64,(.+)$/) || [];
        if (b64) {
          logoUrl = await putPublicObject({
            key: `logos/${restaurantId}-${Date.now()}.${mime.split('/')[1]}`,
            body: Buffer.from(b64, 'base64'),
            contentType: mime,
          });
        }
      }
    } catch (err) {
      console.warn('[logo] object-storage upload failed, keeping inline copy only:', err.message);
    }

    const update = { logoPrint: { dataUrl, escpos, width: w, height: h } };
    if (logoUrl) update.logo = logoUrl;
    await Restaurant.updateOne({ _id: restaurantId }, { $set: update });

    res.json({ logo: logoUrl, logoPrint: update.logoPrint });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/me/inventory/unlock — exchange a password for a short-lived
 * grant so staff are not retyping it for every line of a stock-take (#5).
 *
 * `mode` decides what is checked, answering the open question in the request:
 *   account — the caller's OWN login password. No new secret to distribute, and
 *             the audit trail already names them.
 *   pin     — a shared inventory PIN, for outlets where whoever counts stock has
 *             no login of their own.
 *
 * Failures are deliberately vague ('Incorrect password') and never reveal which
 * mode is configured or whether a PIN has been set.
 */
export async function unlockInventory(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.inventoryLock owner.passwordHash').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const lock = restaurant.settings?.inventoryLock || {};
    if (lock.enabled !== true) {
      // Nothing to unlock — say so rather than minting a pointless grant.
      return res.json({ locked: false });
    }

    const supplied = String(req.body?.password ?? '');
    if (!supplied) return res.status(400).json({ error: 'Password required' });

    let ok = false;

    if (lock.mode === 'pin') {
      const { comparePassword } = await import('../services/auth.service.js');
      ok = !!lock.pinHash && await comparePassword(supplied, lock.pinHash);
    } else {
      // Account mode — check against whoever is actually calling. Shared with
      // the cancel gate (accountPassword.service.js) so the two cannot drift.
      const { verifyOwnAccountPassword } = await import('../services/accountPassword.service.js');
      ok = await verifyOwnAccountPassword(req.user, supplied);
    }

    if (!ok) return res.status(401).json({ error: 'Incorrect password' });

    const { issueUnlockGrant } = await import('../services/inventoryLock.service.js');
    const { token, expiresAt } = issueUnlockGrant({
      restaurantId: String(restaurantId),
      userId: String(req.user.id),
      ttlMinutes: lock.ttlMinutes,
    });
    res.json({ locked: true, token, expiresAt });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /restaurants/me/upi-qr — upload the store's own UPI QR image (#23).
 *
 * The field used to accept only a URL, which meant an owner had to host the image
 * somewhere public first. That was reported as a real blocker during Sip & Kush
 * and Bennepodi setup — nobody running a cafe has a CDN.
 *
 * Note this image is for ON-SCREEN display at settle (SettleSheet). The printed
 * bill generates its own scannable QR from paymentConfig.upiId, so a store that
 * only wants a QR on the bill does not need to upload anything at all.
 *
 * Send { dataUrl: null } to remove.
 */
export async function uploadUpiQr(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { dataUrl } = req.body || {};

    if (!dataUrl) {
      await Restaurant.updateOne({ _id: restaurantId }, { $set: { 'paymentConfig.upiQrImageUrl': '' } });
      return res.json({ upiQrImageUrl: '' });
    }

    const m = String(dataUrl).match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
    if (!m) return res.status(400).json({ error: 'QR must be a PNG, JPEG or WebP image' });

    const body = Buffer.from(m[2], 'base64');
    // A QR is a small graphic; anything larger is a photo pasted by mistake and
    // would bloat the settle sheet for every cashier on every bill.
    if (body.length > 2 * 1024 * 1024) {
      return res.status(400).json({ error: 'QR image must be under 2MB' });
    }

    const { putPublicObject, getObjectStorage } = await import('../services/storage.service.js');
    if (getObjectStorage().mode === 'none') {
      return res.status(503).json({ error: 'Image storage is not configured' });
    }

    const url = await putPublicObject({
      key: `upi-qr/${restaurantId}-${Date.now()}.${m[1].split('/')[1]}`,
      body,
      contentType: m[1],
    });
    await Restaurant.updateOne({ _id: restaurantId }, { $set: { 'paymentConfig.upiQrImageUrl': url } });
    res.json({ upiQrImageUrl: url });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /restaurants/me/print-agent/:agentId — name a paired device and say which
 * printers it drives (#30).
 *
 * Without this, KOT station routing has nothing to target: agents report their own
 * printer keys on connect and every build hardcodes ['bill','kot'], so two paired
 * devices both claim 'kot' and race for the same ticket (first ack wins).
 *
 * Assigning distinct keys — say 'kot-tandoor' on one and 'kot-dessert' on the
 * other — is what makes a station's printerKey resolve to a physical machine.
 * Setting keys marks the entry manual so a reconnect cannot undo it.
 */
export async function updatePrintAgent(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { agentId } = req.params;
    const { deviceLabel, printerKeys } = req.body || {};

    const set = {};
    if (typeof deviceLabel === 'string') {
      set['printAgents.$.deviceLabel'] = deviceLabel.trim().slice(0, 60);
    }
    if (printerKeys !== undefined) {
      if (!Array.isArray(printerKeys)) {
        return res.status(400).json({ error: 'printerKeys must be an array' });
      }
      const keys = [...new Set(
        printerKeys.map((k) => String(k || '').trim().slice(0, 40)).filter(Boolean)
      )].slice(0, 32);
      if (!keys.length) {
        return res.status(400).json({ error: 'A device needs at least one printer key' });
      }
      set['printAgents.$.printerKeys'] = keys;
      set['printAgents.$.printerKeysManual'] = true;
    }
    if (!Object.keys(set).length) {
      return res.status(400).json({ error: 'Nothing to update' });
    }

    const result = await Restaurant.updateOne(
      { _id: restaurantId, 'printAgents.agentId': agentId },
      { $set: set }
    );
    if (!result.matchedCount) return res.status(404).json({ error: 'Device not found' });

    const fresh = await Restaurant.findById(restaurantId).select('printAgents').lean();
    res.json({ agents: (fresh?.printAgents || []).map((a) => ({
      agentId: a.agentId, deviceLabel: a.deviceLabel, platform: a.platform,
      printerKeys: a.printerKeys, printerKeysManual: a.printerKeysManual,
    })) });
  } catch (err) {
    next(err);
  }
}
