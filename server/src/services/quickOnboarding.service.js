import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import MenuItem from '../models/MenuItem.js';
import { hashPassword } from './auth.service.js';
import { generateReadablePassword } from './readablePassword.js';
import { slugify, ensureUniqueSlug } from '../utils/slug.js';
import { generateTableToken, getQrUrlForToken } from './qr.service.js';
import { normalizePhone, isValidPhone } from '../utils/phone.js';
import { applySegmentTemplate } from '../config/plans.js';
import { deriveServiceModel } from '../utils/serviceModel.js';
import { ownerEmailRegexExact } from '../utils/ownerEmail.js';
import Session from '../models/Session.js';

const SEGMENT_ENUM = Restaurant.schema.path('segment').enumValues;
const TRIAL_DAYS = 14;

export class QuickOnboardingError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

function validate(input) {
  const name = String(input.restaurantName ?? '').trim();
  if (name.length < 2 || name.length > 80) throw new QuickOnboardingError(400, 'Restaurant name must be 2–80 characters');
  if (!isValidPhone(input.ownerPhone)) throw new QuickOnboardingError(400, 'Enter a valid 10-digit mobile number');
  const segment = SEGMENT_ENUM.includes(input.segment) ? input.segment : null;
  const n = Number(input.tableCount);
  const min = segment === 'cloud_kitchen' ? 0 : 1;
  if (!Number.isInteger(n) || n < min || n > 100) throw new QuickOnboardingError(400, `Tables must be a whole number from ${min} to 100`);
  const email = input.ownerEmail == null ? '' : String(input.ownerEmail).trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new QuickOnboardingError(400, 'Email looks wrong');
  return {
    name,
    phone: normalizePhone(input.ownerPhone),
    tableCount: n,
    segment,
    email: email || undefined,
    ownerName: String(input.ownerName ?? '').trim().slice(0, 80) || name,
    city: String(input.city ?? '').trim().slice(0, 80) || undefined,
  };
}

export async function quickCreateRestaurant(input, { adminId }) {
  const v = validate(input);

  if (v.email) {
    if (await Restaurant.exists({ 'owner.email': ownerEmailRegexExact(v.email) })) {
      throw new QuickOnboardingError(409, 'Email already registered');
    }
  } else if (await Restaurant.exists({ 'owner.phone': v.phone })) {
    // login() refuses a phone that answers for two stores (OWNER_PHONE_AMBIGUOUS),
    // so a second store on this phone needs an email as its login.
    throw new QuickOnboardingError(409, 'This number already has a store — add an email to use as the login for this one.', 'OWNER_PHONE_TAKEN');
  }

  const password = generateReadablePassword();
  const passwordHash = await hashPassword(password);
  const slug = await ensureUniqueSlug(slugify(v.name) || 'restaurant');

  const plan = {
    tier: 'starter',
    billingInterval: 'monthly',
    isActive: false,
    trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 86400000),
    trialTableLimit: v.tableCount,
    tableLimitOverride: v.tableCount,
  };
  if (v.segment === 'cloud_kitchen') {
    const t = applySegmentTemplate('cloud_starter');
    if (t?.featureOverrides) plan.featureOverrides = t.featureOverrides;
  }

  const restaurant = await Restaurant.create({
    name: v.name,
    slug,
    city: v.city,
    segment: v.segment,
    owner: { name: v.ownerName, email: v.email, phone: v.phone, passwordHash, mustChangePassword: true },
    settings: {
      ...(v.segment === 'cloud_kitchen' ? { deliveryEnabled: true } : {}),
      serviceModel: deriveServiceModel(v.segment),
    },
    flags: (v.segment === 'cafe' || v.segment === 'qsr') ? { spotMapOrdering: true } : {},
    plan,
    onboarding: { phase: 'menu', source: 'admin_quick', createdByAdmin: adminId },
  });

  try {
    if (v.tableCount > 0) {
      const docs = Array.from({ length: v.tableCount }, (_, i) => {
        const token = generateTableToken();
        return {
          restaurantId: restaurant._id,
          tableNumber: i + 1,
          qrToken: token,
          qrUrl: getQrUrlForToken(restaurant._id, token, slug),
        };
      });
      await Table.insertMany(docs, { ordered: true });
    }
  } catch (err) {
    // A store with no tables is worse than a retry. No transactions in this
    // codebase, so undo by hand. Each cleanup is attempted on its own and a
    // cleanup failure is logged, never thrown — the caller must see the ORIGINAL
    // error. Logs name the store id only (no owner fields, no password).
    try {
      await Table.deleteMany({ restaurantId: restaurant._id });
    } catch (cleanupErr) {
      console.error(`[quickOnboarding] ROLLBACK CLEANUP FAILED: tables for restaurant ${restaurant._id} were not removed:`, cleanupErr?.message);
    }
    try {
      await Restaurant.deleteOne({ _id: restaurant._id });
    } catch (cleanupErr) {
      console.error(`[quickOnboarding] ROLLBACK CLEANUP FAILED: restaurant ${restaurant._id} was not removed (orphan store, remove by hand):`, cleanupErr?.message);
    }
    throw err;
  }

  return { restaurant, tableCount: v.tableCount, password };
}

/**
 * Issue a fresh one-time owner password (phone-only owners have no email reset).
 * Stores only the hash, re-arms the first-login prompt and revokes every live
 * owner session — the old password is in those tokens' blast radius. Staff
 * sessions are untouched. Returns the plaintext once, for the caller's response.
 */
export async function resetOwnerPassword(restaurantId) {
  const password = generateReadablePassword();
  const passwordHash = await hashPassword(password);
  const restaurant = await Restaurant.findOneAndUpdate(
    { _id: restaurantId },
    { $set: { 'owner.passwordHash': passwordHash, 'owner.mustChangePassword': true } },
    { new: true, projection: { name: 1, slug: 1, 'owner.email': 1, 'owner.phone': 1 } },
  ).lean();
  if (!restaurant) return null;
  // Owner sessions are written by createSession(token, restaurant._id, 'Restaurant', ...).
  // Session's cache-invalidation plugin flushes authCache on this write, so a
  // revoked token is refused on its next request.
  await Session.updateMany(
    { userId: restaurant._id, userModel: 'Restaurant', isRevoked: false },
    { $set: { isRevoked: true, revokedAt: new Date() } },
  );
  const tableCount = await Table.countDocuments({ restaurantId: restaurant._id });
  return { restaurant, tableCount, password };
}

export async function getQuickStatus(restaurantId) {
  const r = await Restaurant.findById(restaurantId)
    .select('owner.mustChangePassword onboarding.firstOwnerLoginAt')
    .lean();
  if (!r) return null;
  const [menuItemCount, tableCount] = await Promise.all([
    MenuItem.countDocuments({ restaurantId }),
    Table.countDocuments({ restaurantId }),
  ]);
  const firstOwnerLoginAt = r.onboarding?.firstOwnerLoginAt ?? null;
  return {
    ownerSignedIn: !!firstOwnerLoginAt,
    firstOwnerLoginAt,
    passwordChanged: r.owner?.mustChangePassword === false,
    menuItemCount,
    tableCount,
  };
}
