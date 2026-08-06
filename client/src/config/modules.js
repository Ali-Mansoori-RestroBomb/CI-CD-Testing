/**
 * Module tick-boxes an owner can grant a team member (#28).
 *
 * Mirrors server/src/config/modules.js — the SERVER is the source of truth and
 * enforces these; this copy exists only to draw the boxes and filter the nav.
 * Keys must stay in step, so both files carry the same list and both are tested.
 *
 * Two levels:
 *   module key        e.g. "orders"        full read + write
 *   module:view       e.g. "orders:view"   reads only
 *   module:action     e.g. "orders:settle" one write power on top of view-only
 */
export const MODULES = [
  {
    key: 'orders',
    label: 'Orders & tables',
    hint: 'Take orders, spot map, running tables, kitchen view',
    actions: [
      { key: 'punch', label: 'Take new orders' },
      { key: 'settle', label: 'Settle bills' },
      { key: 'status', label: 'Change order status' },
      { key: 'move', label: 'Move order to another table' },
      { key: 'approve', label: 'Approve / reject orders' },
      { key: 'print', label: 'Print bills and KOTs' },
    ],
  },
  {
    key: 'menu',
    label: 'Menu & offers',
    hint: 'Dishes, prices, categories, offers',
    actions: [
      { key: 'availability', label: 'Mark items in / out of stock' },
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory',
    hint: 'Stock, recipes, purchases, waste',
    actions: [
      { key: 'stock', label: 'Record stock counts and waste' },
    ],
  },
  {
    key: 'reports',
    label: 'Reports & analytics',
    hint: 'Sales reports, analytics, AI insights',
    actions: [],
  },
  {
    key: 'cash',
    label: 'Cash & expenses',
    hint: 'Cash register, shifts, expenses',
    actions: [
      { key: 'expense', label: 'Record expenses' },
      { key: 'approve', label: 'Approve / reject / void expenses' },
    ],
  },
  {
    key: 'guests',
    label: 'Guests & marketing',
    hint: 'Customers, reviews, complaints, campaigns',
    actions: [],
  },
  {
    key: 'team',
    label: 'Team',
    hint: 'Staff logins and roles',
    actions: [],
  },
  {
    key: 'settings',
    label: 'Settings',
    hint: 'Restaurant settings, printers, integrations',
    actions: [],
  },
];

export const MODULE_KEYS = MODULES.map((m) => m.key);

export const ALL_PERMISSION_KEYS = MODULES.flatMap((m) => [
  m.key,
  `${m.key}:view`,
  ...(m.actions || []).map((a) => `${m.key}:${a.key}`),
]);

/**
 * Nav paths each module covers, for filtering the sidebar.
 *
 * A path listed under no module is never hidden — the same fail-open rule the
 * server uses, so a page we forgot to map stays reachable rather than vanishing
 * mid-service.
 */
export const MODULE_NAV_PATHS = {
  orders: ['/orders', '/take-order', '/qsr-pos', '/table-map', '/tables', '/ordering-flow', '/captain', '/kitchen', '/prep-today'],
  menu: ['/menu', '/menu/upsell', '/menu/intelligence', '/menu/service-slots', '/offers', '/combo-templates', '/menu-doctor'],
  inventory: ['/inventory'],
  reports: ['/reports', '/analytics', '/brain'],
  cash: ['/cash-register', '/expenses', '/payments'],
  guests: ['/reviews', '/complaints', '/customers', '/riders', '/rooms', '/room-orders',
    '/marketing', '/marketing-kit', '/marketing-kit/reviews', '/marketing-kit/campaigns',
    '/marketing-kit/content', '/marketing-kit/redeem', '/marketing-kit/settings'],
  team: ['/staff'],
  settings: ['/settings', '/connect/import', '/aggregator', '/support', '/launchpad'],
};

/**
 * Can a member with these ticks open this nav page?
 *
 * View-only still shows the page — being able to look at Reports without
 * editing anything is the main reason the level exists. The server refuses the
 * writes.
 */
export function canAccessNavPath(permissions, path) {
  if (!Array.isArray(permissions) || permissions.length === 0) return true;
  for (const [mod, paths] of Object.entries(MODULE_NAV_PATHS)) {
    if (paths.includes(path)) {
      return permissions.some((p) => p === mod || p.startsWith(`${mod}:`));
    }
  }
  return true;   // unmapped path — never hide it
}

/**
 * What level is set for a module: 'none' | 'choose' | 'full'.
 *
 * "choose" means the owner picked individual capabilities. Being able to OPEN
 * the area is implicit in that — a member who could settle a bill but not load
 * the orders screen would just see a page of 403s.
 */
export function levelFor(permissions, moduleKey) {
  const perms = Array.isArray(permissions) ? permissions : [];
  if (perms.includes(moduleKey)) return 'full';
  if (perms.some((p) => p.startsWith(`${moduleKey}:`))) return 'choose';
  return 'none';
}
