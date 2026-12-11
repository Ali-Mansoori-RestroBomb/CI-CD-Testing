import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import { hasPlanFeature } from '../config/plans.js';
import { orderCategories } from '../utils/categoryOrder.js';

/**
 * GET /public/business/:slug — everything the public business page at
 * <slug>.restrobomb.com shows: who the business is, how to reach it, what it
 * sells at what price, and its policies. This is the page a payment gateway
 * (Razorpay) reviews before approving a store, so it is public and read-only.
 *
 * Policies come back as the owner's own text, or null — null means the page
 * shows the standard wording filled from these same details. The owner's login
 * email is never exposed; only a contact email they typed in themselves.
 */
export async function getBusinessPage(req, res, next) {
  try {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    if (!slug) return res.status(400).json({ error: 'Slug required' });

    const r = await Restaurant.findOne({ slug })
      .select('name legalName slug logo address addressLine2 city state pincode gstin fssai isSuspended owner.phone plan settings.businessPage settings.deliveryEnabled settings.takeawayEnabled settings.gstRatePercent settings.operatingHours settings.timezone settings.categoryOrder settings.smartFeatures segment')
      .lean();
    if (!r || r.isSuspended) return res.status(404).json({ error: 'Restaurant not found' });

    const items = await MenuItem.find({ restaurantId: r._id, isAvailable: { $ne: false } })
      .select('name price category isVeg description sortOrder')
      .sort({ sortOrder: 1, name: 1 })
      .lean();
    const byCat = new Map();
    for (const it of items) {
      const cat = (it.category || '').trim() || 'Other';
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat).push({ name: it.name, price: it.price, isVeg: it.isVeg !== false, description: it.description || undefined });
    }
    const menu = orderCategories([...byCat.keys()], r.settings?.categoryOrder)
      .map((category) => ({ category, items: byCat.get(category) }));

    const bp = r.settings?.businessPage || {};
    const delivers = r.segment === 'cloud_kitchen'
      || (r.settings?.deliveryEnabled === true && hasPlanFeature(r, 'delivery'));
    const orNull = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

    res.set('Cache-Control', 'public, max-age=300');
    return res.json({
      restaurantId: r._id,
      slug: r.slug,
      name: r.name,
      legalName: orNull(r.legalName),
      logo: orNull(r.logo),
      address: [r.address, r.addressLine2, r.city, [r.state, r.pincode].filter(Boolean).join(' ')]
        .map((x) => (x || '').trim()).filter(Boolean).join(', ') || null,
      gstin: orNull(r.gstin),
      fssai: orNull(r.fssai),
      phone: orNull(bp.contactPhone) || orNull(r.owner?.phone),
      email: orNull(bp.contactEmail),
      operatingHours: r.settings?.operatingHours || [],
      gstRatePercent: r.settings?.gstRatePercent ?? null,
      delivers,
      ordersOnline: delivers || r.settings?.takeawayEnabled === true,
      menu,
      policies: {
        terms: orNull(bp.terms),
        privacy: orNull(bp.privacy),
        refund: orNull(bp.refund),
        delivery: orNull(bp.delivery),
      },
    });
  } catch (err) {
    next(err);
  }
}
