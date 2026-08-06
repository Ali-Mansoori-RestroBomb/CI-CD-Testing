/**
 * Per-staff module permissions (#28).
 *
 * The design constraint that makes this shippable: **permissions RESTRICT, they
 * never grant.** A staff member's base role stays the floor — every existing
 * `requireOwnerOrManager` / `requireKitchen` / … gate on all 36 route files is
 * untouched and still runs. This layer only subtracts on top.
 *
 * That matters for two reasons:
 *   • it is impossible to accidentally widen access by mis-mapping a path, and
 *   • it needs one middleware rather than edits to 260 call sites, which is why
 *     the earlier attempt at this feature was abandoned.
 *
 * A staff member with NO permissions list keeps exactly the access their role
 * always had. Nothing changes for anyone until an owner ticks boxes.
 */

/**
 * The tick-boxes an owner sees, and the API areas each covers.
 *
 * `segments` are the path segment right after /restaurants/:restaurantId/ —
 * that is how every restaurant-scoped route is addressed.
 */
export const MODULES = [
  {
    key: 'orders',
    label: 'Orders & tables',
    hint: 'Take orders, spot map, running tables',
    segments: ['orders', 'tables', 'sessions', 'merged-tables', 'seating-suggestions',
      'bill-requests', 'room-service', 'waitlist', 'lucky-bill'],
  },
  {
    key: 'menu',
    label: 'Menu & offers',
    hint: 'Dishes, prices, categories, offers',
    segments: ['menu', 'items', 'categories', 'offers', 'banners'],
  },
  {
    key: 'inventory',
    label: 'Inventory',
    hint: 'Stock, recipes, purchases, waste',
    segments: ['inventory'],
  },
  {
    key: 'reports',
    label: 'Reports & analytics',
    hint: 'Sales reports, analytics, AI insights',
    segments: ['reports', 'analytics', 'brain'],
  },
  {
    key: 'cash',
    label: 'Cash & expenses',
    hint: 'Cash register, shifts, expenses',
    segments: ['expenses', 'shifts'],
  },
  {
    key: 'guests',
    label: 'Guests & marketing',
    hint: 'Customers, reviews, complaints, campaigns',
    segments: ['customers', 'reviews', 'complaints', 'marketing', 'whatsapp', 'riders'],
  },
  {
    key: 'team',
    label: 'Team',
    hint: 'Staff logins and roles',
    segments: ['staff'],
  },
  {
    key: 'settings',
    label: 'Settings',
    hint: 'Restaurant settings, printers, integrations',
    segments: ['support', 'offline'],
  },
];

export const MODULE_KEYS = MODULES.map((m) => m.key);

/**
 * Segments every signed-in staff member needs regardless of their ticks.
 *
 * `me` is the restaurant bootstrap the dashboard shell loads on every page —
 * gating it would blank the whole app, which is the very bug #25 was about.
 */
const ALWAYS_ALLOWED = new Set(['me']);

const SEGMENT_TO_MODULE = new Map();
for (const m of MODULES) {
  for (const seg of m.segments) SEGMENT_TO_MODULE.set(seg, m.key);
}

/**
 * Which module governs this request path, or null if none does.
 *
 * Returning null means "not governed" and the caller ALLOWS it. Failing open is
 * deliberate: an unmapped path is still protected by its own role gate, so the
 * worst case is a permission tick that does not bite. Failing closed would lock
 * staff out of endpoints nobody remembered to map — a far worse outcome for a
 * restaurant mid-service.
 *
 * @param {string} pathname e.g. "/64ab.../inventory/ingredients"
 */
export function moduleForPath(pathname) {
  const parts = String(pathname || '').split('?')[0].split('/').filter(Boolean);
  if (!parts.length) return null;
  // parts[0] is the restaurantId (or "me"); the segment after it names the area.
  const seg = parts[0] === 'me' ? parts[0] : parts[1];
  if (!seg || ALWAYS_ALLOWED.has(seg)) return null;
  return SEGMENT_TO_MODULE.get(seg) || null;
}

/**
 * May this staff member use this path?
 *
 * @param {string[]|undefined} permissions the staff's ticks; empty/absent means
 *   "role default", i.e. unrestricted — this is what keeps every existing staff
 *   member working untouched.
 */
export function canAccessPath(permissions, pathname) {
  if (!Array.isArray(permissions) || permissions.length === 0) return true;
  const mod = moduleForPath(pathname);
  if (!mod) return true;
  return permissions.includes(mod);
}

/** Drop anything that is not a real module key, and de-duplicate. */
export function sanitizePermissions(input) {
  if (!Array.isArray(input)) return undefined;
  const clean = [...new Set(input.map((k) => String(k ?? '').trim()).filter((k) => MODULE_KEYS.includes(k)))];
  return clean.length ? clean : undefined;
}
