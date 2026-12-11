import Restaurant from '../models/Restaurant.js';
import { assertRestaurantAccess } from '../middleware/auth.middleware.js';

const MAX_BANNERS = 10;
const TITLE_MAX_LENGTH = 200;

function isValidUrl(s) {
  if (!s || typeof s !== 'string') return true;
  try {
    new URL(s);
    return true;
  } catch {
    return false;
  }
}

export async function getBanners(req, res, next) {
  try {
    const restaurantId = assertRestaurantAccess(req, ['owner', 'manager']);
    const restaurant = await Restaurant.findById(restaurantId)
      .select('banners')
      .lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const banners = (restaurant.banners || []).sort(
      (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
    );
    res.json({ banners });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}

export async function updateBanners(req, res, next) {
  try {
    const restaurantId = assertRestaurantAccess(req, ['owner', 'manager']);
    const { banners: raw } = req.body;
    if (!Array.isArray(raw)) {
      return res.status(400).json({ error: 'banners must be an array' });
    }
    if (raw.length > MAX_BANNERS) {
      return res.status(400).json({
        error: `Maximum ${MAX_BANNERS} banners allowed`,
      });
    }
    const banners = raw.map((b, i) => {
      const title = typeof b.title === 'string' ? b.title.trim() : '';
      const imageUrl = typeof b.imageUrl === 'string' ? b.imageUrl.trim() : '';
      const link = typeof b.link === 'string' ? b.link.trim() : '';
      if (!imageUrl) {
        const err = new Error('Each banner must have imageUrl');
        err.status = 400;
        throw err;
      }
      if (title.length > TITLE_MAX_LENGTH) {
        const err = new Error(`title must be at most ${TITLE_MAX_LENGTH} characters`);
        err.status = 400;
        throw err;
      }
      if (link && !isValidUrl(link)) {
        const err = new Error('link must be a valid URL');
        err.status = 400;
        throw err;
      }
      const startAt = b.startAt ? new Date(b.startAt) : null;
      const endAt = b.endAt ? new Date(b.endAt) : null;
      if (startAt && endAt && startAt >= endAt) {
        const err = new Error('startAt must be before endAt');
        err.status = 400;
        throw err;
      }
      return {
        title: title || '',
        imageUrl,
        link: link || '',
        startAt: startAt || undefined,
        endAt: endAt || undefined,
        sortOrder: typeof b.sortOrder === 'number' ? b.sortOrder : i,
      };
    });
    const restaurant = await Restaurant.findByIdAndUpdate(
      restaurantId,
      { banners },
      { new: true, runValidators: true }
    )
      .select('banners')
      .lean();
    const out = (restaurant.banners || []).sort(
      (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
    );
    res.json({ banners: out });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}
