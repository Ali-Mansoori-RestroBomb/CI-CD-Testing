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
 * Subdomains we must never hand to a restaurant slug — a restaurant slug becomes
 * `<slug>.<PWA_DOMAIN>`, so a reserved slug would shadow a system host (app/api/…)
 * or an infra hostname, breaking that store (or worse). Keep in sync with real DNS.
 */
export const RESERVED_SLUGS = new Set([
  'app', 'api', 'www', 'admin', 'superadmin', 'order', 'orders', 'kitchen', 'kds',
  'staff', 'owner', 'finder', 'fleet', 'rider', 'print', 'printer',
  'mail', 'email', 'smtp', 'imap', 'pop', 'ftp', 'ssh', 'ns1', 'ns2', 'dns',
  'cdn', 'static', 'assets', 'img', 'images', 'media', 'files', 'download', 'downloads',
  'public', 'dashboard', 'pay', 'payment', 'payments', 'checkout', 'billing',
  'webhook', 'webhooks', 'status', 'health', 'metrics', 'monitor',
  'blog', 'help', 'support', 'docs', 'doc', 'about', 'pricing', 'contact', 'sales',
  'login', 'signin', 'signup', 'register', 'auth', 'account', 'accounts',
  'my', 'go', 'link', 'links', 'qr', 'test', 'staging', 'stage', 'dev', 'prod', 'production',
  'restrobomb', 'tableos', 'ws', 'socket', 'sockets', 'root', 'noreply', 'no-reply', 'info',
  // Website CMS app and the draft preview site (own nginx server blocks).
  'cms', 'preview',
]);

/**
 * Normalize + validate a user-supplied slug for use as a PWA subdomain.
 * @returns {{ ok: true, slug: string } | { ok: false, error: string }}
 */
export function validateSlug(raw) {
  const slug = slugify(raw || '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) return { ok: false, error: 'Please enter a link name (letters, numbers and hyphens).' };
  if (slug.length < 3) return { ok: false, error: 'Link name must be at least 3 characters.' };
  if (slug.length > 40) return { ok: false, error: 'Link name must be 40 characters or fewer.' };
  if (RESERVED_SLUGS.has(slug)) return { ok: false, error: `“${slug}” is reserved — please choose another.` };
  return { ok: true, slug };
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
