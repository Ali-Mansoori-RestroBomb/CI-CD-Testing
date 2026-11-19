import bcrypt from 'bcryptjs';
import Restaurant from '../models/Restaurant.js';
import { hasPlanFeature } from '../config/plans.js';

// Never leak the pin hash to the client — replace it with a boolean flag.
const publicKiosk = (k) => {
  const o = k?.toObject ? k.toObject() : { ...k };
  const { exitPinHash, ...rest } = o || {};
  return { ...rest, hasExitPin: !!exitPinHash };
};

// requireOwnerOrManager authenticates + checks role/restaurantId presence, but
// does NOT compare the URL :rid against the caller's own restaurantId. Guard it
// here so one tenant cannot address another tenant's kiosk settings via the URL.
// (Mirrors assertOwnRestaurant in brainExtension.controller.js.)
function assertOwnRestaurant(req, res) {
  if (String(req.user?.restaurantId) !== String(req.params.rid)) {
    res.status(403).json({ error: 'Forbidden' });
    return false;
  }
  return true;
}

/**
 * Whether kiosk self-pay ('self' / 'both') can actually collect money here.
 * Only Razorpay works at the kiosk today (its checkout opens on the tablet); the
 * on-screen UPI QR for other gateways is still a placeholder. And the order is only
 * held for payment when dine-in pre-pay is on — under 'post_pay' the kiosk would
 * silently fall back to pay-at-counter. reason: 'plan' | 'gateway' | 'post_pay' | null.
 */
export function kioskSelfPayStatus(r) {
  if (!hasPlanFeature(r, 'onlinePayments')) return { ready: false, reason: 'plan' };
  const pc = r?.paymentConfig || {};
  if (!pc.onlinePaymentsEnabled || pc.activeGateway !== 'razorpay'
    || !pc.razorpay?.keyId || !pc.razorpay?.keySecretEncrypted) {
    return { ready: false, reason: 'gateway' };
  }
  if (!['pre_pay', 'both'].includes(pc.dineInPaymentMode)) return { ready: false, reason: 'post_pay' };
  return { ready: true, reason: null };
}

const KIOSK_SELECT = 'settings.kiosk plan paymentConfig';

export async function getKioskSettings(req, res, next) {
  try {
    if (!assertOwnRestaurant(req, res)) return;
    // No .lean() — we want a hydrated Mongoose doc so schema defaults apply for
    // restaurants whose settings.kiosk subdoc was never fully materialized.
    const r = await Restaurant.findById(req.user.restaurantId).select(KIOSK_SELECT);
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    res.json({ kiosk: publicKiosk(r.settings?.kiosk || {}), selfPay: kioskSelfPayStatus(r) });
  } catch (e) {
    next(e);
  }
}

export async function updateKioskSettings(req, res, next) {
  try {
    if (!assertOwnRestaurant(req, res)) return;
    const b = req.body || {};
    const set = {};
    for (const k of ['enabled', 'askName', 'askPhone']) {
      if (typeof b[k] === 'boolean') set[`settings.kiosk.${k}`] = b[k];
    }
    if (['counter', 'self', 'both'].includes(b.paymentMode)) {
      if (b.paymentMode !== 'counter') {
        const cur = await Restaurant.findById(req.user.restaurantId).select('plan paymentConfig').lean();
        if (!kioskSelfPayStatus(cur).ready) {
          return res.status(400).json({ error: 'Set up Razorpay with dine-in pre-pay in Payment settings before turning on kiosk self-pay' });
        }
      }
      set['settings.kiosk.paymentMode'] = b.paymentMode;
    }
    if (b.orderTypes && typeof b.orderTypes === 'object') {
      if (typeof b.orderTypes.dineIn === 'boolean') set['settings.kiosk.orderTypes.dineIn'] = b.orderTypes.dineIn;
      if (typeof b.orderTypes.takeaway === 'boolean') set['settings.kiosk.orderTypes.takeaway'] = b.orderTypes.takeaway;
    }
    if (Number.isFinite(b.autoResetSeconds)) {
      set['settings.kiosk.autoResetSeconds'] = Math.min(120, Math.max(5, b.autoResetSeconds));
    }
    if (typeof b.exitPin === 'string' && /^\d{4}$/.test(b.exitPin)) {
      set['settings.kiosk.exitPinHash'] = bcrypt.hashSync(b.exitPin, 10);
    }
    if (b.brandColor === null || (typeof b.brandColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.brandColor))) {
      set['settings.kiosk.brandColor'] = b.brandColor;
    }
    if (b.backgroundImageUrl === null || (typeof b.backgroundImageUrl === 'string' && /^https?:\/\//.test(b.backgroundImageUrl))) {
      set['settings.kiosk.backgroundImageUrl'] = b.backgroundImageUrl;
    }
    if (Object.keys(set).length > 0) {
      await Restaurant.updateOne({ _id: req.user.restaurantId }, { $set: set });
    }
    // Hydrated fetch (no .lean()) so schema defaults fill in any field not yet
    // persisted — a partial PATCH still returns the full kiosk shape.
    const r = await Restaurant.findById(req.user.restaurantId).select(KIOSK_SELECT);
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    res.json({ kiosk: publicKiosk(r.settings?.kiosk || {}), selfPay: kioskSelfPayStatus(r) });
  } catch (e) {
    next(e);
  }
}

export async function verifyExitPin(req, res, next) {
  try {
    if (!assertOwnRestaurant(req, res)) return;
    // .lean() is fine here — we only read the hash, no defaults needed.
    const r = await Restaurant.findById(req.user.restaurantId).select('settings.kiosk.exitPinHash').lean();
    const hash = r?.settings?.kiosk?.exitPinHash;
    const ok = !!hash && typeof req.body?.pin === 'string' && bcrypt.compareSync(req.body.pin, hash);
    res.json({ ok });
  } catch (e) {
    next(e);
  }
}
