/**
 * Module tick-boxes an owner can grant a team member (#28).
 *
 * Mirrors server/src/config/modules.js — the SERVER is the source of truth and
 * enforces these; this copy exists only to draw the boxes and filter the nav.
 * Keys must stay in step, so both files carry the same list and both are tested.
 *
 * Three levels:
 *   module key           e.g. "orders"           everything in the area
 *   module:feature       e.g. "guests:reviews"   one feature inside it
 *   module:action        e.g. "orders:settle"    one specific power
 */
export const MODULES = [
  {
    key: 'orders',
    label: 'Orders & tables',
    hint: 'Take orders, spot map, running tables, kitchen view',
    segments: [
      { key: 'orders', label: 'Orders' },
      { key: 'tables', label: 'Tables & spot map' },
      { key: 'sessions', label: 'Table sessions' },
      { key: 'merged-tables', label: 'Merged tables' },
      { key: 'seating-suggestions', label: 'Seating suggestions' },
      { key: 'bill-requests', label: 'Bill requests' },
      { key: 'room-service', label: 'Room service' },
      { key: 'waitlist', label: 'Waitlist' },
      { key: 'lucky-bill', label: 'Lucky bill' },
      { key: 'offline', label: 'Offline sync' },
    ],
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
    key: 'aggregator',
    label: 'Aggregator (Swiggy / Zomato)',
    hint: 'Connect, pause, catalog and sync alerts',
    segments: [{ key: 'aggregator', label: 'Aggregator' }],
    actions: [],
  },
  {
    key: 'menu',
    label: 'Menu & offers',
    hint: 'Dishes, prices, categories, offers',
    segments: [
      { key: 'menu', label: 'Dishes & categories' },
      { key: 'items', label: 'Items' },
      { key: 'categories', label: 'Categories' },
      { key: 'offers', label: 'Offers' },
      { key: 'banners', label: 'Banners' },
    ],
    actions: [
      { key: 'availability', label: 'Mark items in / out of stock' },
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory',
    hint: 'Stock, recipes, purchases, waste',
    segments: [
      { key: 'inventory', label: 'Stock, recipes & purchases' },
    ],
    actions: [
      { key: 'stock', label: 'Record stock counts and waste' },
    ],
  },
  {
    key: 'reports',
    label: 'Reports & analytics',
    hint: 'Sales reports, analytics, AI insights',
    segments: [
      { key: 'reports', label: 'Sales reports' },
      { key: 'analytics', label: 'Analytics' },
      { key: 'brain', label: 'AI insights' },
    ],
    actions: [],
  },
  {
    key: 'cash',
    label: 'Cash & expenses',
    hint: 'Cash register, shifts, expenses',
    segments: [
      { key: 'expenses', label: 'Expenses' },
      { key: 'shifts', label: 'Cash register & shifts' },
    ],
    actions: [
      { key: 'expense', label: 'Record expenses' },
      { key: 'approve', label: 'Approve / reject / void expenses' },
    ],
  },
  {
    key: 'guests',
    label: 'Guests & marketing',
    hint: 'Customers, reviews, complaints, campaigns',
    segments: [
      { key: 'customers', label: 'Customers' },
      { key: 'reviews', label: 'Reviews' },
      { key: 'complaints', label: 'Complaints' },
      { key: 'whatsapp', label: 'WhatsApp' },
      { key: 'riders', label: 'Riders' },
    ],
    actions: [],
  },
  {
    key: 'marketing',
    label: 'Marketing Kit',
    hint: 'Google reviews, campaigns, content calendar, events',
    segments: [
      { key: 'home', label: 'Kit home & insights' },
      { key: 'reviews', label: 'Google reviews' },
      { key: 'campaigns', label: 'WhatsApp campaigns' },
      { key: 'content', label: 'Content calendar' },
      { key: 'events', label: 'Events' },
      { key: 'leads', label: 'Catering leads' },
      { key: 'redeem', label: 'Redeem rewards' },
      { key: 'google', label: 'Google account link' },
      { key: 'settings', label: 'Kit settings' },
    ],
    actions: [],
  },
  {
    key: 'team',
    label: 'Team',
    hint: 'Staff logins and roles',
    segments: [
      { key: 'staff', label: 'Staff logins' },
      { key: 'custom-roles', label: 'Custom roles' },
    ],
    actions: [],
  },
  {
    key: 'hr',
    label: 'HR & attendance',
    hint: 'Employee records, duty timings, daily attendance register',
    // ONE segment, named for the module — same as `ops` and `inventory`.
    // See server/src/config/modules.js for why: moduleForPath keys off the
    // first path segment after the restaurant id, which is always 'hr' for
    // every route under /hr/*.
    segments: [
      { key: 'hr', label: 'HR & attendance' },
    ],
    actions: [
      { key: 'mark', label: 'Mark attendance' },
    ],
  },
  {
    key: 'bills',
    label: 'Bills & reminders',
    hint: 'Rent, electricity and other recurring bills',
    // ONE segment, named for the module — see the `hr` note above.
    segments: [
      { key: 'bills', label: 'Bills' },
    ],
    actions: [],
  },
  {
    key: 'settings',
    label: 'Settings',
    hint: 'Restaurant settings, printers, payments, data',
    segments: [
      { key: 'settings', label: 'Restaurant settings' },
      { key: 'payments', label: 'Payment details & UPI QR' },
      { key: 'printers', label: 'Printers & agents' },
      { key: 'data', label: 'Data export & deletion' },
      { key: 'kiosk-settings', label: 'Kiosk mode' },
      { key: 'support', label: 'Support tickets' },
    ],
    actions: [],
  },
  {
    key: 'ops',
    label: 'Operations',
    hint: 'Daily processes, checklists and their history',
    // See server/src/config/modules.js for why this is a single 'ops'
    // segment, not 'processes'/'today' — moduleForPath keys off the first
    // path segment, which is always 'ops' for every route under /ops/*.
    segments: [
      { key: 'ops', label: 'Operations' },
    ],
    actions: [
      { key: 'tick', label: 'Complete tasks' },
    ],
  },
];

export const MODULE_KEYS = MODULES.map((m) => m.key);

export const ALL_PERMISSION_KEYS = MODULES.flatMap((m) => [
  m.key,
  `${m.key}:view`,
  ...m.segments.map((sg) => `${m.key}:${sg.key}`),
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
  orders: ['/orders', '/take-order', '/qsr-pos', '/table-map', '/tables', '/ordering-flow', '/captain', '/kitchen', '/prep-today', '/waitlist'],
  menu: ['/menu', '/menu/upsell', '/menu/intelligence', '/menu/service-slots', '/offers', '/combo-templates', '/menu-doctor'],
  inventory: ['/inventory'],
  reports: ['/reports', '/analytics', '/brain'],
  cash: ['/cash-register', '/expenses', '/payments'],
  guests: ['/reviews', '/complaints', '/customers', '/riders', '/rooms', '/room-orders'],
  // Moved out of `guests` with the module split — leaving them here would file
  // the nav under one module while the server enforced another, so a CMO would
  // see no Kit link and a `guests`-only member would see one that 403s.
  marketing: ['/marketing', '/marketing-kit', '/marketing-kit/reviews', '/marketing-kit/campaigns',
    '/marketing-kit/content', '/marketing-kit/redeem', '/marketing-kit/settings'],
  team: ['/staff'],
  // /aggregator is its own module now; it was filed under settings here.
  aggregator: ['/aggregator'],
  // Same reasoning as the `ops` entry's comment further down: leaving this
  // unmapped would hide /hr/* from a from-scratch custom role with no way to
  // grant it.
  hr: ['/hr/attendance', '/hr/people'],
  // The Bills page (utility-bills plan, client task) lives at /bills.
  bills: ['/bills'],
  settings: ['/settings', '/connect/import', '/support', '/launchpad'],
  // task-7 review, Minor 14: this was `[]` while only the builder API existed
  // (restaurant-operations Task 4), before the UI (Task 7) landed. Left empty
  // after the UI shipped, `/ops` fell through canAccessNavPath's "unmapped
  // path" branch — fine (fail-open, `!strict`) for a built-in role, but a
  // from-scratch custom role runs `strict: true`, where an unmapped path is
  // HIDDEN. An owner could tick the `ops` box for a custom role and the
  // member would still never see the tab, with no way to grant it.
  ops: ['/ops'],
};

/**
 * Can a member with these ticks open this nav page?
 *
 * `strict` mirrors the server's allow-list mode for a from-scratch custom role
 * (see enforceModulePermissions): with no built-in role underneath, nothing is
 * implied, so an unmapped path is HIDDEN rather than waved through. Leaving it
 * open would put links in the sidebar that the server then 403s.
 */
export function canAccessNavPath(permissions, path, { strict = false } = {}) {
  const perms = Array.isArray(permissions) ? permissions : [];
  if (!strict && perms.length === 0) return true;
  for (const [mod, paths] of Object.entries(MODULE_NAV_PATHS)) {
    if (paths.includes(path)) {
      return perms.some((p) => p === mod || p.startsWith(`${mod}:`));
    }
  }
  return !strict;   // unmapped path — never hidden from a built-in role
}

/** What level is set for a module: 'none' | 'choose' | 'full'. */
export function levelFor(permissions, moduleKey) {
  const perms = Array.isArray(permissions) ? permissions : [];
  if (perms.includes(moduleKey)) return 'full';
  if (perms.some((p) => p.startsWith(`${moduleKey}:`))) return 'choose';
  return 'none';
}
