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

/**
 * Hot upsell candidates — marketing-tier restaurants scored by engagement,
 * so BDAs pitch the ripe ones (active, growing, redeeming) for the full plan.
 * Score blends 30-day activity + captured audience + proven redemptions.
 */
export async function getHotLeads(req, res, next) {
  try {
    const MarketingScan = (await import('../models/MarketingScan.js')).default;
    const Customer = (await import('../models/Customer.js')).default;
    const Voucher = (await import('../models/Voucher.js')).default;
    const MarketingReview = (await import('../models/MarketingReview.js')).default;
    const WhatsappOptIn = (await import('../models/WhatsappOptIn.js')).default;

    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const kits = await Restaurant.find({ 'plan.tier': 'marketing' })
      .select('name owner.name owner.phone owner.email plan.currentPeriodEndsAt createdAt')
      .lean();

    const rows = await Promise.all(
      kits.map(async (r) => {
        const rid = r._id;
        const [scans30d, customers, optIns, redeemed, reviews] = await Promise.all([
          MarketingScan.countDocuments({ restaurantId: rid, createdAt: { $gte: since } }),
          Customer.countDocuments({ restaurantId: rid }),
          WhatsappOptIn.countDocuments({ restaurantId: rid, status: 'in' }),
          Voucher.countDocuments({ restaurantId: rid, status: 'used' }),
          MarketingReview.countDocuments({ restaurantId: rid, createdAt: { $gte: since } }),
        ]);
        // Weighted engagement — redemptions (proven value) + captured audience matter most.
        const score = scans30d * 1 + customers * 2 + optIns * 1 + redeemed * 5 + reviews * 2;
        return {
          restaurantId: rid,
          name: r.name,
          ownerName: r.owner?.name || '',
          ownerPhone: r.owner?.phone || '',
          ownerEmail: r.owner?.email || '',
          renewsAt: r.plan?.currentPeriodEndsAt || null,
          scans30d,
          customers,
          optIns,
          redeemed,
          reviews,
          score,
        };
      })
    );

    rows.sort((a, b) => b.score - a.score);
    return res.json({ leads: rows });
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
