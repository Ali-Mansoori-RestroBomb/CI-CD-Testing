import MenuItem from '../../../models/MenuItem.js';

/**
 * F6 (#176): which dishes to suggest for what the guest asked. Available items in
 * this restaurant matching every kind; specials first, then by name; top two.
 */

const FILTERS = {
  spicy: { spiceLevel: { $in: ['medium', 'hot'] } },
  starter: { category: /starter|snack|appeti/i },
  special: { $or: [{ isChefSpecial: true }, { isTodaysSpecial: true }] },
  jain: { isJain: true },
  veg: { isVeg: true },
  dessert: { category: /dessert|sweet/i },
};

const TOPIC_ORDER = ['spicy', 'starter', 'dessert', 'jain', 'veg', 'special'];
const TOPIC_WORD = { spicy: 'Spicy', starter: 'Starter', dessert: 'Meethe', jain: 'Jain', veg: 'Veg', special: 'Special' };

export function topicFor(kinds) {
  const k = TOPIC_ORDER.find((x) => kinds.includes(x));
  return k ? TOPIC_WORD[k] : null;
}

const isSpecial = (r) => (r.isChefSpecial || r.isTodaysSpecial ? 1 : 0);

async function topTwo(restaurantId, kinds, Model) {
  const rows = await Model.find({ restaurantId, isAvailable: true, $and: kinds.map((k) => FILTERS[k]) })
    .select('name isChefSpecial isTodaysSpecial')
    .lean();
  rows.sort((a, b) => isSpecial(b) - isSpecial(a) || a.name.localeCompare(b.name));
  return rows.slice(0, 2).map((r) => r.name);
}

export async function suggestForGuest(restaurantId, kinds, Model = MenuItem) {
  const known = (kinds || []).filter((k) => FILTERS[k]);
  if (!known.length) return null;
  let names = await topTwo(restaurantId, known, Model);
  // "starter mein accha" with no special starters still names two starters.
  if (!names.length && known.includes('special') && known.length > 1) {
    names = await topTwo(restaurantId, known.filter((k) => k !== 'special'), Model);
  }
  if (!names.length) return null;
  return { topic: topicFor(known), names };
}
