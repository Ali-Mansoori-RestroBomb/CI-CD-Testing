import Restaurant from '../models/Restaurant.js';

export function slugify(name) {
  if (name == null || typeof name !== 'string') return '';
  return name
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');
}

/**
 * Return a unique slug. If baseSlug is taken, append -1, -2, etc.
 * @param {string} baseSlug
 * @param {string} [excludeId] - restaurant _id to exclude from uniqueness check (for updates)
 */
export async function ensureUniqueSlug(baseSlug, excludeId = null) {
  const base = (baseSlug && String(baseSlug).trim()) ? slugify(baseSlug) : '';
  let slug = base || 'restaurant';
  let n = 0;
  const filter = { slug };
  if (excludeId) filter._id = { $ne: excludeId };
  while (await Restaurant.findOne(filter)) {
    n += 1;
    slug = `${base || 'restaurant'}-${n}`;
    filter.slug = slug;
  }
  return slug;
}
