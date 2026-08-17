import MenuItem from '../models/MenuItem.js';
import MarketingReview from '../models/MarketingReview.js';
import Offer from '../models/Offer.js';
import { festivalsInMonth, seasonFor } from './marketingFestivals.js';
import { currentMonthKey } from './marketingSocial.service.js';

const DAY = 86400000;

/**
 * Gather the real signals that ground a content calendar in the venue's own data:
 * menu, most-loved dishes (reviews), active offers, festivals, and own-momentum.
 * Pure aggregation — no LLM. Returns the input object the generator consumes.
 *
 * @param {object} restaurant  lean Restaurant doc
 * @param {{ month?: string, now?: Date|string }} [opts]
 */
export async function gatherContentInputs(restaurant, opts = {}) {
  const rid = restaurant._id;
  const month = opts.month || currentMonthKey();
  const now = opts.now ? new Date(opts.now) : new Date();

  const items = await MenuItem.find({ restaurantId: rid, isAvailable: { $ne: false } })
    .select('name category').limit(60).lean();
  const dishes = items.map((i) => ({ name: i.name, category: i.category || '' }));
  const categories = [...new Set(dishes.map((d) => d.category).filter(Boolean))];

  const reviews = await MarketingReview.find({ restaurantId: rid })
    .select('aspects dishes createdAt').lean();

  // Most-loved dishes + top aspect (from food-tagged reviews)
  const dishCount = new Map();
  const aspectCount = { food: 0, ambience: 0, service: 0 };
  for (const rv of reviews) {
    for (const a of rv.aspects || []) if (a in aspectCount) aspectCount[a] += 1;
    if ((rv.aspects || []).includes('food')) {
      for (const d of rv.dishes || []) {
        const n = (d.name || '').trim();
        if (n) dishCount.set(n, (dishCount.get(n) || 0) + 1);
      }
    }
  }
  const lovedDishes = [...dishCount.entries()]
    .map(([name, mentions]) => ({ name, mentions }))
    .sort((a, b) => b.mentions - a.mentions).slice(0, 10);
  const rankedAspects = Object.entries(aspectCount).sort((a, b) => b[1] - a[1]);
  const topAspect = rankedAspects[0] && rankedAspects[0][1] > 0 ? rankedAspects[0][0] : null;

  // Active offers overlapping the plan month
  const monthStart = new Date(`${month}-01T00:00:00Z`);
  const monthEnd = new Date(new Date(monthStart).setUTCMonth(monthStart.getUTCMonth() + 1));
  const offerRows = await Offer.find({
    restaurantId: rid, isActive: true,
    startAt: { $lt: monthEnd }, endAt: { $gt: monthStart },
  }).select('label type value code startAt endAt').lean();
  const offers = offerRows.map((o) => ({
    label: o.label,
    kind: o.type,
    valueText: o.type === 'percentage' ? `${o.value}% off`
      : o.type === 'fixed' ? `₹${o.value} off`
      : o.type === 'combo' ? 'combo deal' : 'special price',
    code: o.code || null,
    startAt: o.startAt || null,
    endAt: o.endAt || null,
  }));

  // Own-momentum: dish mentions in last 30d vs the prior 30d
  const d30 = new Date(now.getTime() - 30 * DAY);
  const d60 = new Date(now.getTime() - 60 * DAY);
  const recent = new Map();
  const prior = new Map();
  for (const rv of reviews) {
    const t = new Date(rv.createdAt);
    const bucket = t >= d30 ? recent : (t >= d60 ? prior : null);
    if (!bucket) continue;
    for (const d of rv.dishes || []) {
      const n = (d.name || '').trim();
      if (n) bucket.set(n, (bucket.get(n) || 0) + 1);
    }
  }
  const momentum = [...recent.entries()]
    .filter(([, r]) => r >= 3) // min-sample guard
    .map(([name, r]) => {
      const p = prior.get(name) || 0;
      const deltaPct = p ? Math.round(((r - p) / p) * 100) : 100;
      return { name, deltaPct };
    })
    .filter((m) => m.deltaPct > 0)
    .sort((a, b) => b.deltaPct - a.deltaPct).slice(0, 5);

  return {
    restaurantName: restaurant.name,
    city: restaurant.city || '',
    persona: restaurant.settings?.marketing?.aiPersona || 'standard',
    menu: { dishes, categories, todaysSpecial: restaurant.settings?.marketing?.todaysSpecial || '' },
    lovedDishes,
    topAspect,
    offers,
    festivals: festivalsInMonth(month),
    momentum,
    season: seasonFor(`${month}-15`),
  };
}
