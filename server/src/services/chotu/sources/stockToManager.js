/**
 * B9.8 (#226) — stock alerts to the MANAGER, not to the owner.
 *
 * The clearest case for the escalation ladder (B3.2): the manager is standing
 * in the shop and can send someone for paneer; the owner can only worry. So
 * the manager gets it now, and the owner hears about it only if nobody acted
 * within the hour — and then as follow-through, not as the same alert again.
 *
 * That ladder is already built. This source only has to write the manager's
 * half correctly: `role: 'manager'`, `kind: 'alert'`, one note per manager, so
 * `planEscalations` can find it and `deliverSlot` can route it by that
 * manager's own module ticks (C9).
 *
 * Three at a time, worst first. A manager who opens WhatsApp to eleven stock
 * alerts reads none of them, and the eleventh is not more urgent than the
 * first — it is just longer.
 */
import Ingredient from '../../../models/Ingredient.js';
import Staff from '../../../models/Staff.js';

/** More than this and it is a stock-take, not an alert. */
export const MAX_PER_SLOT = 3;

const qty = (n, unit) => `${Number(n.toFixed(2))} ${unit}`.trim();

const WORDING = Object.freeze({
  hinglish: {
    out: (name) => `${name} khatam ho gaya.`,
    low: (name, have, par) => `${name} sirf ${have} bacha hai (${par} hona chahiye).`,
  },
  en: {
    out: (name) => `${name} has run out.`,
    low: (name, have, par) => `${name} is down to ${have} (par is ${par}).`,
  },
  hi: {
    out: (name) => `${name} ख़त्म हो गया।`,
    low: (name, have, par) => `${name} सिर्फ़ ${have} बचा है (${par} होना चाहिए)।`,
  },
});

/**
 * The ingredients worth telling someone about, worst first.
 *
 * Pure. Out of stock beats low; among equals, the one furthest below its par,
 * measured as a fraction so a 2 kg shortfall of paneer outranks 2 g of saffron.
 */
export function pickAlerts(ingredients, limit = MAX_PER_SLOT) {
  const rows = [];
  for (const i of ingredients || []) {
    const par = Number(i?.minimumStock) || 0;
    const have = Number(i?.currentStock) || 0;
    // No par set is not "below par" — it is a shop that never said what it keeps.
    if (par <= 0) continue;
    if (have > par) continue;
    rows.push({ ingredient: i, have, par, out: have <= 0, shortfall: (par - have) / par });
  }
  return rows
    .sort((a, b) => (Number(b.out) - Number(a.out)) || (b.shortfall - a.shortfall))
    .slice(0, limit);
}

export const stockToManagerSource = {
  key: 'stock_manager',
  // The sweep: a stock-out at 6pm is worth knowing at 6pm, not tomorrow morning.
  slots: ['sweep'],
  minTier: 'full',
  async collect({ restaurant }) {
    const [ingredients, managers] = await Promise.all([
      Ingredient.find({ restaurantId: restaurant._id, isActive: { $ne: false } })
        .select('name unit currentStock minimumStock').lean(),
      Staff.find({ restaurantId: restaurant._id, role: 'manager', isActive: { $ne: false } })
        .select('_id').lean(),
    ]);
    if (!managers.length) return []; // nobody to tell; the owner's own stock notes are B9 elsewhere

    const alerts = pickAlerts(ingredients);
    const w = WORDING.hinglish;
    const out = [];
    for (const { ingredient, have, par, out: isOut } of alerts) {
      const body = isOut
        ? w.out(ingredient.name)
        : w.low(ingredient.name, qty(have, ingredient.unit), qty(par, ingredient.unit));
      for (const m of managers) {
        out.push({
          role: 'manager',
          staffId: m._id,
          kind: 'alert',
          topic: 'stock',
          severity: isOut ? 'urgent' : 'attention',
          body,
          facts: { ingredient: ingredient.name, have, par, unit: ingredient.unit },
          screen: 'inventory',
          refType: 'ingredient',
          refId: ingredient._id,
          deepLink: '/inventory',
          // Per ingredient per manager per day: the sweep runs every 15 minutes,
          // and the same paneer is not news four times an hour.
          dedupeKey: `stock-${ingredient._id}-${isOut ? 'out' : 'low'}`,
        });
      }
    }
    return out;
  },
};

export default stockToManagerSource;
