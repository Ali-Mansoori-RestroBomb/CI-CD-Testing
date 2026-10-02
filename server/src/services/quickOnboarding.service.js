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
    if (await Restaurant.exists({ 'owner.email': v.email })) {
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
    // codebase, so undo by hand.
    await Table.deleteMany({ restaurantId: restaurant._id });
    await Restaurant.deleteOne({ _id: restaurant._id });
    throw err;
  }

  return { restaurant, tableCount: v.tableCount, password };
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
