/**
 * Module tick-boxes an owner can grant a team member (#28).
 *
 * Mirrors server/src/config/modules.js — the SERVER is the source of truth and
 * enforces these; this copy exists only to draw the boxes and filter the nav.
 * Keys must stay in step, so both files carry the same list and both are tested.
 *
 * Permissions RESTRICT only: a member with no ticks keeps their role's usual
 * access, which is why turning this on changes nothing for existing staff.
 */
export const MODULES = [
  {
    key: 'orders',
    label: 'Orders & tables',
    hint: 'Take orders, spot map, running tables',
  },
  {
    key: 'menu',
    label: 'Menu & offers',
    hint: 'Dishes, prices, categories, offers',
  },
  {
    key: 'inventory',
    label: 'Inventory',
    hint: 'Stock, recipes, purchases, waste',
  },
  {
    key: 'reports',
    label: 'Reports & analytics',
    hint: 'Sales reports, analytics, AI insights',
  },
  {
    key: 'cash',
    label: 'Cash & expenses',
    hint: 'Cash register, shifts, expenses',
  },
  {
    key: 'guests',
    label: 'Guests & marketing',
    hint: 'Customers, reviews, complaints, campaigns',
  },
  {
    key: 'team',
    label: 'Team',
    hint: 'Staff logins and roles',
  },
  {
    key: 'settings',
    label: 'Settings',
    hint: 'Restaurant settings, printers, integrations',
  },
];

export const MODULE_KEYS = MODULES.map((m) => m.key);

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

/** Can a member with these ticks open this nav path? */
export function canAccessNavPath(permissions, path) {
  if (!Array.isArray(permissions) || permissions.length === 0) return true;
  for (const [mod, paths] of Object.entries(MODULE_NAV_PATHS)) {
    if (paths.includes(path)) return permissions.includes(mod);
  }
  return true;   // unmapped path — never hide it
}
