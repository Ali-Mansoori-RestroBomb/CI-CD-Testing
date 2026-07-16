import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import { hashPassword, generateSecurePassword } from '../services/auth.service.js';
import { isEmailConfigured, sendRestaurantOwnerCredentials } from '../services/email.service.js';
import { slugify, ensureUniqueSlug } from '../utils/slug.js';
import { generateMarketingQrPdf, marketingLinks } from '../services/marketingQr.service.js';

/**
 * Superadmin "Create Marketing Kit" wizard endpoints
 * (spec: docs/superpowers/specs/2026-07-15-marketing-kit-design.md, onboarding section).
 */

export async function createMarketingKit(req, res, next) {
  try {
    const { owner, restaurant: rest } = req.body || {};
    if (!owner || !rest) return res.status(400).json({ error: 'owner and restaurant objects required' });
    const { name: ownerName, email, phone } = owner;
    if (!ownerName || !email || !phone || !rest.name) {
      return res.status(400).json({ error: 'owner.name, owner.email, owner.phone, restaurant.name required' });
    }
    const existing = await Restaurant.findOne({ 'owner.email': email });
    if (existing) return res.status(409).json({ error: 'Email already registered' });

    const plainPassword = generateSecurePassword();
    const passwordHash = await hashPassword(plainPassword);
    const slug = await ensureUniqueSlug(slugify(rest.name) || 'restaurant');

    const restaurant = await Restaurant.create({
      name: String(rest.name).trim().slice(0, 120),
      slug,
      owner: { name: String(ownerName).trim(), email: String(email).trim().toLowerCase(), phone: String(phone).trim(), passwordHash },
      city: rest.city ? String(rest.city).trim().slice(0, 80) : undefined,
      address: rest.area ? String(rest.area).trim().slice(0, 120) : undefined,
      segment: 'cafe',
      plan: {
        tier: 'marketing',
        billingInterval: 'yearly',
        isActive: true,
        activatedAt: new Date(),
        currentPeriodEndsAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      },
      settings: {
        marketing: {
          googleReviewUrl: rest.googleReviewUrl ? String(rest.googleReviewUrl).trim() : '',
          googlePlaceId: rest.googlePlaceId ? String(rest.googlePlaceId).trim() : '',
          instagramHandle: rest.instagramHandle ? String(rest.instagramHandle).trim().replace(/^@/, '') : '',
          followRewardText: rest.followRewardText ? String(rest.followRewardText).trim() : '',
        },
      },
    });

    let emailSent = false;
    if (isEmailConfigured()) {
      try {
        const base = process.env.LOGIN_URL || (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
        await sendRestaurantOwnerCredentials({
          to: email,
          ownerName,
          restaurantName: restaurant.name,
          password: plainPassword,
          loginUrl: `${base}/login`,
        });
        emailSent = true;
      } catch (emailErr) {
        console.error('[createMarketingKit] Email send failed:', emailErr.message);
      }
    }

    const out = restaurant.toObject();
    delete out.owner.passwordHash;
    const links = marketingLinks(restaurant);
    const payload = {
      restaurant: out,
      emailSent,
      message: emailSent
        ? 'Marketing Kit created — credentials emailed to the owner.'
        : 'Marketing Kit created — share the temporary password with the owner.',
      reviewUrl: links.reviewUrl,
      menuUrl: links.menuUrl,
    };
    if (!emailSent) payload.temporaryPassword = plainPassword;
    return res.status(201).json(payload);
  } catch (err) {
    next(err);
  }
}

export async function getMarketingKitReadiness(req, res, next) {
  try {
    const restaurant = await Restaurant.findById(req.params.restaurantId)
      .select('name owner.phone settings.marketing plan')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const m = restaurant.settings?.marketing || {};
    const menuItemCount = await MenuItem.countDocuments({ restaurantId: restaurant._id });
    return res.json({
      name: restaurant.name,
      tier: restaurant.plan?.tier,
      menuSeeded: menuItemCount > 0,
      menuItemCount,
      googleLinked: !!m.googleReviewUrl,
      placeIdSet: !!m.googlePlaceId,
      instagramSet: !!m.instagramHandle,
      followRewardSet: !!m.followRewardText,
      ownerPhoneSet: !!restaurant.owner?.phone,
    });
  } catch (err) {
    next(err);
  }
}

export async function getMarketingKitQrPdf(req, res, next) {
  try {
    const restaurant = await Restaurant.findById(req.params.restaurantId).select('name slug').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const buffer = await generateMarketingQrPdf(restaurant);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=marketing-kit-qrs-${restaurant.slug || restaurant._id}.pdf`);
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
}
