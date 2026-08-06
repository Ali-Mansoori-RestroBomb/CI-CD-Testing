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
 *
 * ── Two levels ──────────────────────────────────────────────────────────────
 * Level 1, per module:  no access · view only · full
 *   "orders"        full read + write
 *   "orders:view"   GET requests only
 * Level 2, on top of view-only: specific write powers handed back
 *   "orders:settle" also allowed to settle a bill
 *
 * Every action below maps to a route that genuinely exists. Offering a tick-box
 * that enforces nothing would be worse than not offering it — the owner would
 * believe they had restricted something they had not.
 */

export const MODULES = [
  {
    key: 'orders',
    label: 'Orders & tables',
    hint: 'Take orders, spot map, running tables, kitchen view',
    segments: ['orders', 'tables', 'sessions', 'merged-tables', 'seating-suggestions',
      'bill-requests', 'room-service', 'waitlist', 'lucky-bill'],
    actions: [
      { key: 'punch', label: 'Take new orders', match: [['POST', /^\/[^/]+\/orders(\/manual)?$/]] },
      { key: 'settle', label: 'Settle bills', match: [['POST', /^\/[^/]+\/orders\/[^/]+\/settle$/]] },
      { key: 'status', label: 'Change order status', match: [['PATCH', /^\/[^/]+\/orders\/[^/]+\/status$/]] },
      { key: 'move', label: 'Move order to another table', match: [['POST', /^\/[^/]+\/orders\/[^/]+\/move-to-table$/]] },
      { key: 'approve', label: 'Approve / reject orders', match: [
        ['POST', /^\/[^/]+\/orders\/[^/]+\/approve$/],
        ['POST', /^\/[^/]+\/orders\/[^/]+\/reject$/],
      ] },
      { key: 'print', label: 'Print bills and KOTs', match: [
        ['POST', /^\/[^/]+\/orders\/print$/],
        ['GET', /^\/[^/]+\/orders\/[^/]+\/receipt-escpos$/],
      ] },
    ],
  },
  {
    key: 'menu',
    label: 'Menu & offers',
    hint: 'Dishes, prices, categories, offers',
    segments: ['menu', 'items', 'categories', 'offers', 'banners'],
    actions: [
      { key: 'availability', label: 'Mark items in / out of stock', match: [
        ['POST', /^\/[^/]+\/menu\/items\/[^/]+\/availability(\/reset)?$/],
      ] },
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory',
    hint: 'Stock, recipes, purchases, waste',
    segments: ['inventory'],
    actions: [
      { key: 'stock', label: 'Record stock counts and waste', match: [
        ['POST', /^\/[^/]+\/inventory\/(daily-stock|waste|stock-take)/],
        ['PATCH', /^\/[^/]+\/inventory\/daily-stock/],
      ] },
    ],
  },
  {
    key: 'reports',
    label: 'Reports & analytics',
    hint: 'Sales reports, analytics, AI insights',
    segments: ['reports', 'analytics', 'brain'],
    actions: [],
  },
  {
    key: 'cash',
    label: 'Cash & expenses',
    hint: 'Cash register, shifts, expenses',
    segments: ['expenses', 'shifts'],
    actions: [
      { key: 'expense', label: 'Record expenses', match: [['POST', /^\/[^/]+\/expenses$/]] },
      { key: 'approve', label: 'Approve / reject / void expenses', match: [
        ['POST', /^\/[^/]+\/expenses\/[^/]+\/(approve|reject|void)$/],
      ] },
    ],
  },
  {
    key: 'guests',
    label: 'Guests & marketing',
    hint: 'Customers, reviews, complaints, campaigns',
    segments: ['customers', 'reviews', 'complaints', 'marketing', 'whatsapp', 'riders'],
    actions: [],
  },
  {
    key: 'team',
    label: 'Team',
    hint: 'Staff logins and roles',
    segments: ['staff', 'custom-roles'],
    actions: [],
  },
  {
    key: 'settings',
    label: 'Settings',
    hint: 'Restaurant settings, printers, integrations',
    segments: ['support', 'offline'],
    actions: [],
  },
];

export const MODULE_KEYS = MODULES.map((m) => m.key);

/** Every permission key an owner may store, e.g. "orders", "orders:view", "orders:settle". */
export const ALL_PERMISSION_KEYS = MODULES.flatMap((m) => [
  m.key,
  `${m.key}:view`,
  ...(m.actions || []).map((a) => `${m.key}:${a.key}`),
]);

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
const MODULE_BY_KEY = new Map(MODULES.map((m) => [m.key, m]));

/**
 * Which module governs this request path, or null if none does.
 *
 * Returning null means "not governed" and the caller ALLOWS it. Failing open is
 * deliberate: an unmapped path is still protected by its own role gate, so the
 * worst case is a permission tick that does not bite. Failing closed would lock
 * staff out of endpoints nobody remembered to map — a far worse outcome for a
 * restaurant mid-service.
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
 * May this staff member make this request?
 *
 * @param {string[]|undefined} permissions the staff's ticks; empty/absent means
 *   "role default", i.e. unrestricted — this is what keeps every existing staff
 *   member working untouched.
 * @param {string} pathname restaurant-scoped path
 * @param {string} method HTTP verb; defaults to GET so a caller that omits it
 *   gets the SAFER read-only answer rather than accidentally permitting writes.
 */
export function canAccessPath(permissions, pathname, method = 'GET') {
  if (!Array.isArray(permissions) || permissions.length === 0) return true;

  const modKey = moduleForPath(pathname);
  if (!modKey) return true;

  // Full access to the module.
  if (permissions.includes(modKey)) return true;

  const verb = String(method || 'GET').toUpperCase();
  const path = String(pathname || '').split('?')[0];

  // View-only covers every read in the module.
  if (verb === 'GET' && permissions.includes(`${modKey}:view`)) return true;

  // A specific write power handed back on top of view-only.
  const mod = MODULE_BY_KEY.get(modKey);
  for (const action of mod?.actions || []) {
    if (!permissions.includes(`${modKey}:${action.key}`)) continue;
    for (const [m, rx] of action.match) {
      if (m === verb && rx.test(path)) return true;
    }
  }
  return false;
}

/** Drop anything that is not a real permission key, and de-duplicate. */
export function sanitizePermissions(input) {
  if (!Array.isArray(input)) return undefined;
  const valid = new Set(ALL_PERMISSION_KEYS);
  const clean = [...new Set(input.map((k) => String(k ?? '').trim()).filter((k) => valid.has(k)))];
  return clean.length ? clean : undefined;
}
