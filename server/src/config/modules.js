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
        // Reprinting / dismissing a ticket that failed to print (see
        // SEGMENT_ALIASES: /print-jobs/* is part of the Orders feature).
        ['POST', /^\/[^/]+\/print-jobs\/(retry|dismiss|reroute)$/],
        // Rerouting a dead printer's new tickets to a working one, and stopping it.
        ['POST', /^\/[^/]+\/print-redirects$/],
        ['DELETE', /^\/[^/]+\/print-redirects\/[^/]+$/],
      ] },
    ],
  },
  {
    key: 'aggregator',
    label: 'Aggregator (Swiggy / Zomato)',
    hint: 'Connect, pause, catalog and sync alerts',
    // Mounted in app.js as `/restaurants/:rid/aggregator`, so this segment
    // never appeared in a route file and the map never saw it.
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
      { key: 'availability', label: 'Mark items in / out of stock', match: [
        ['POST', /^\/[^/]+\/menu\/items\/[^/]+\/availability(\/reset)?$/],
      ] },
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
      { key: 'expense', label: 'Record expenses', match: [
        ['POST', /^\/[^/]+\/expenses$/],
        ['POST', /^\/[^/]+\/expenses\/supplier-payments(\/preview|\/[^/]+\/apply-advance)?$/],
        ['POST', /^\/[^/]+\/expenses\/envelope\/deposits$/],
      ] },
      { key: 'approve', label: 'Approve / reject / void expenses', match: [
        ['POST', /^\/[^/]+\/expenses\/[^/]+\/(approve|reject|void)$/],
        ['POST', /^\/[^/]+\/expenses\/supplier-payments\/[^/]+\/void$/],
        ['POST', /^\/[^/]+\/expenses\/envelope\/deposits\/[^/]+\/void$/],
      ] },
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
    // These are SUB-paths of /marketing/*, not top-level route segments, so
    // they are resolved by MARKETING_FEATURE below rather than by the shared
    // segment map — several of these words ("reviews", "settings") name other
    // areas entirely and would collide.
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
    // `moduleForPath` keys off parts[1], the first path segment after the
    // restaurant id, which for every /hr/* route is literally 'hr'. Declaring
    // 'attendance' or 'people' here would repeat the bug documented on `ops`:
    // they could never be looked up, so the tick-box would enforce nothing.
    segments: [
      { key: 'hr', label: 'HR & attendance' },
    ],
    actions: [
      { key: 'mark', label: 'Mark attendance', match: [
        ['PATCH', /^\/[^/]+\/hr\/attendance\/[^/]+$/],
      ] },
    ],
  },
  {
    key: 'bills',
    label: 'Bills & reminders',
    hint: 'Rent, electricity and other recurring bills',
    // ONE segment, named for the module — every route is /:rid/bills/...,
    // and `moduleForPath` keys off that first segment (see `hr` above).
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
      // Mounted via `router.use('/:rid', kioskRoutes)` in restaurant.routes.js,
      // so the segment never appeared in a route file.
      { key: 'kiosk-settings', label: 'Kiosk mode' },
      { key: 'support', label: 'Support tickets' },
    ],
    actions: [],
  },
  {
    key: 'ops',
    label: 'Operations',
    hint: 'Daily processes, checklists and their history',
    // Fixed by task-4 review (finding B): this used to list 'processes' and
    // 'today' as segments, but `moduleForPath` keys off `parts[1]` — the
    // FIRST path segment after the restaurant id — which for every /ops/*
    // route (processes, today, and Tasks 5/6's runs/entries) is always
    // literally 'ops'. 'processes'/'today' could never be looked up, so the
    // permission lookup missed every time and the tick-box enforced nothing.
    // Mirrors `inventory` below: one top-level mount, one segment, same key
    // as the module itself.
    segments: [
      { key: 'ops', label: 'Operations' },
    ],
    actions: [
      { key: 'tick', label: 'Complete tasks', match: [
        ['POST', /^\/[^/]+\/ops\/runs\/[^/]+\/entries\/[^/]+$/],
        // Handing in an assigned job is the same power as ticking a checklist
        // entry — both are "I did this". Without this line a staff member
        // narrowed to `ops:view` + `ops:tick` could tick today's list and then
        // be refused on their own assigned task, which reads as a bug to them
        // and has no defensible reason behind it.
        ['POST', /^\/[^/]+\/ops\/tasks\/[^/]+\/submit$/],
      ] },
      { key: 'assign', label: 'Create and review tasks', match: [
        // Creating a job or a recurring standard, and reviewing what comes
        // back. The first pattern deliberately ENDS at /tasks — the submit
        // route below it must stay open to whoever the task is FOR, or a
        // cashier could never hand in their own work.
        ['POST', /^\/[^/]+\/ops\/tasks$/],
        ['POST', /^\/[^/]+\/ops\/tasks\/[^/]+\/review$/],
        ['POST', /^\/[^/]+\/ops\/task-templates$/],
        ['PATCH', /^\/[^/]+\/ops\/task-templates\/[^/]+$/],
        ['DELETE', /^\/[^/]+\/ops\/task-templates\/[^/]+$/],
      ] },
    ],
  },
];

export const MODULE_KEYS = MODULES.map((m) => m.key);

/** Every permission key an owner may store, e.g. "orders", "orders:view", "orders:settle". */
export const ALL_PERMISSION_KEYS = MODULES.flatMap((m) => [
  m.key,
  `${m.key}:view`,
  // One key per FEATURE inside the area, e.g. "guests:reviews". These are the
  // path segments the routes already use, so the mapping is structural rather
  // than a hand-written guess about which routes a tick covers.
  ...m.segments.map((sg) => `${m.key}:${sg.key}`),
  ...(m.actions || []).map((a) => `${m.key}:${a.key}`),
]);

/**
 * Which Kit area a `/marketing/<sub>` path belongs to.
 *
 * Anything unlisted falls to `home`, which is the read-only landing data —
 * the safe default if a new Kit endpoint appears before this map is updated.
 */
const MARKETING_FEATURE = {
  stats: 'home', today: 'home', attribution: 'home', competitors: 'home',
  'qr-pdf': 'home', 'upgrade-request': 'home',
  reviews: 'reviews', 'google-health': 'reviews',
  broadcasts: 'campaigns',
  social: 'content', special: 'content',
  events: 'events',
  'catering-leads': 'leads',
  vouchers: 'redeem',
  settings: 'settings',
};

/** The Kit sub-area for a marketing path, e.g. "campaigns". */
function marketingFeature(parts) {
  const sub = parts[2];
  if (!sub) return 'home';
  // /google/refresh pulls new reviews — that is review work. Everything else
  // under /google links or unlinks the account itself.
  if (sub === 'google') return parts[3] === 'refresh' ? 'reviews' : 'google';
  return MARKETING_FEATURE[sub] || 'home';
}

/**
 * Route segments that belong to an existing feature rather than being one.
 *
 * `/print-jobs/*` and `/print-redirects/*` (failed-print alerts) list, reprint,
 * dismiss and reroute tickets shown on the order screens. It is Orders work, and giving it its own
 * segment would grow a new tick-box in every Access panel for a flag-gated
 * banner. So it resolves as the Orders feature: `orders:view` reads the list,
 * `orders:print` (the action above) reprints and dismisses.
 */
const SEGMENT_ALIASES = { 'print-jobs': 'orders', 'print-redirects': 'orders' };

/** Which feature inside its module a path belongs to, e.g. "reviews". */
export function featureForPath(pathname) {
  const parts = String(pathname || '').split('?')[0].split('/').filter(Boolean);
  if (!parts.length) return null;
  if (parts[0] === 'me') {
    const sub = parts[1];
    return sub ? (ME_FEATURE[sub] || 'settings') : null;
  }
  if (parts[1] === 'marketing') return marketingFeature(parts);
  const seg = parts[1] || null;
  return (seg && SEGMENT_ALIASES[seg]) || seg;
}

/**
 * Segments every signed-in staff member needs regardless of their ticks.
 *
 * `me` is the restaurant bootstrap the dashboard shell loads on every page —
 * gating it would blank the whole app, which is the very bug #25 was about.
 */
const ALWAYS_ALLOWED = new Set(['me']);

/**
 * Self-service and lookup routes that sit under a governed segment but are not
 * that area's business.
 *
 * /staff/push-subscribe registers the CALLER'S OWN device for alerts, and
 * /staff/names is the waiter-name lookup the table map needs. Both live under
 * `staff`, which made the Team area read as "full access for every role" —
 * wrong on its face, and under a from-scratch role it would silently break
 * notifications for anyone without Team ticked.
 */
const ALWAYS_ALLOWED_PATHS = [
  /^\/[^/]+\/staff\/push-(un)?subscribe$/,
  /^\/[^/]+\/staff\/names$/,
];

/**
 * Routes under /restaurants/me that a from-scratch role may reach regardless.
 *
 * GET /me is the shell's bootstrap on every page — without it the app blanks,
 * which is exactly the #25 failure. Everything ELSE under /me (settings,
 * payment config, logo, data export) is governed by the `settings` module in
 * strict mode; leaving it ungoverned would be a hole in an allow-list.
 */
const ME_BOOTSTRAP = '/me';

/**
 * GET /me/logo-print is the same shape of exemption as GET /me above, just
 * split out of the bootstrap payload later: browser-print stores fetch it to
 * draw the receipt logo, whatever the caller's role or ticks. moduleForPath
 * already treats it as ungoverned (ME_SELF_SERVICE_READ_ONLY), which is enough
 * in narrowing mode — but strict mode denies anything moduleForPath maps to
 * null, so a from-scratch role loses the logo unless this path is named here
 * too, same as ME_BOOTSTRAP.
 */
const ME_LOGO_PRINT = '/me/logo-print';

/**
 * /restaurants/me/* is 46 routes — the restaurant's own configuration, plus a
 * handful of per-user odds and ends. Treating the whole prefix as ungoverned
 * meant ticks could never restrict payment details, the logo, printer pairing
 * or a full data export. These maps close that.
 */

/**
 * Per-user odds and ends every member needs, whatever their ticks.
 * Writes here only ever affect the caller.
 */
const ME_SELF_SERVICE_ANY_METHOD = new Set([
  'dismissed-flags',      // per-user UI state
  'push-subscription',    // registers the CALLER'S OWN device for alerts
]);

/**
 * Readable by anyone (the POS needs them to draw itself) but WRITABLE only with
 * Settings access — changing the ordering flow reconfigures the restaurant, it
 * is not a personal preference.
 */
const ME_SELF_SERVICE_READ_ONLY = new Set([
  'guided-flow', 'fast-pos-flow', 'ordering-flow',
  'frequent-items',
  'logo-print',           // browser-print draws it on every bill, whatever the role
]);

/** Where the rest of /me belongs. Anything unlisted is configuration. */
const ME_MODULE = {
  ai: 'reports',
  'combo-templates': 'menu',
  'menu-templates': 'menu',
  inventory: 'inventory',
  // Sending a marketing push is Kit work. It sat under `guests` because the Kit
  // did, and was left behind when marketing was promoted to its own module.
  'send-marketing-push': 'marketing',
};

/** …and which FEATURE inside that module, so ticks bite at the same grain. */
const ME_FEATURE = {
  'payment-config': 'payments', 'upi-qr': 'payments',
  'print-agent': 'printers', 'print-agent-token': 'printers', 'connect-agent': 'printers',
  data: 'data',
  logo: 'settings', settings: 'settings', onboarding: 'settings',
  'self-order-qr': 'settings', 'delivery-qr': 'settings',
  ai: 'brain', 'combo-templates': 'menu', 'menu-templates': 'menu',
  // 'campaigns', not 'marketing': the feature key must name a sub-area of the
  // marketing module, and there is no `marketing:marketing`. Pointing it at the
  // module's own name would make a `marketing:campaigns` tick miss the one
  // route that is most obviously campaign work.
  inventory: 'inventory', 'send-marketing-push': 'campaigns',
};

const SEGMENT_TO_MODULE = new Map();
for (const m of MODULES) {
  // marketing's "segments" are sub-paths of /marketing/*, not top-level
  // segments. Registering them here would make `reviews` and `settings`
  // resolve to the wrong module.
  if (m.key === 'marketing') continue;
  for (const seg of m.segments) SEGMENT_TO_MODULE.set(seg.key, m.key);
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
export function moduleForPath(pathname, method = 'GET') {
  const parts = String(pathname || '').split('?')[0].split('/').filter(Boolean);
  if (!parts.length) return null;
  // parts[0] is the restaurantId (or "me"); the segment after it names the area.
  const clean = String(pathname).split('?')[0];
  const verb = String(method || 'GET').toUpperCase();
  if (parts[0] === 'me') {
    const sub = parts[1];
    // GET /me is the shell bootstrap every page loads. PATCH /me rewrites the
    // restaurant's settings and must NOT ride on that exemption.
    if (!sub) return verb === 'GET' ? null : 'settings';
    if (ME_SELF_SERVICE_ANY_METHOD.has(sub)) return null;
    // Readable so the POS can draw itself; writing reconfigures the restaurant.
    if (ME_SELF_SERVICE_READ_ONLY.has(sub) && verb === 'GET') return null;
    return ME_MODULE[sub] || 'settings';
  }
  const seg = parts[1];
  // The dashboard bell is readable by everyone — gating it would blank the
  // bell for restricted staff. But these two routes rewrite RESTAURANT-wide
  // state, not the caller's own, so they are governed like any other setting.
  if (seg === 'notifications') {
    const verb = String(method || 'GET').toUpperCase();
    const sub = parts[2];
    if (verb === 'PATCH' && sub === 'settings') return 'settings';
    if (verb === 'POST' && sub === 'read-all') return 'settings';
    return null;
  }
  if (!seg || ALWAYS_ALLOWED.has(seg)) return null;
  if (ALWAYS_ALLOWED_PATHS.some((rx) => rx.test(clean))) return null;
  if (seg === 'marketing') return 'marketing';
  return SEGMENT_TO_MODULE.get(SEGMENT_ALIASES[seg] || seg) || null;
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
export function canAccessPath(permissions, pathname, method = 'GET', options = {}) {
  const { strict = false } = options;
  const path = String(pathname || '').split('?')[0];

  // A from-scratch role has no built-in role beneath it, so nothing is implied:
  // the tick list IS the whole grant, and anything unlisted is refused.
  if (strict) {
    if (path === ME_BOOTSTRAP && String(method || 'GET').toUpperCase() === 'GET') return true;
    if (path === ME_LOGO_PRINT && String(method || 'GET').toUpperCase() === 'GET') return true;
    if (ALWAYS_ALLOWED_PATHS.some((rx) => rx.test(path))) return true;
    if (!Array.isArray(permissions) || permissions.length === 0) return false;
    const modKey = moduleForPath(path, method);
    if (!modKey) return false;                       // unmapped ⇒ denied
    return grantedFor(permissions, modKey, path, method);
  }

  if (!Array.isArray(permissions) || permissions.length === 0) return true;

  const modKey = moduleForPath(pathname, method);
  if (!modKey) return true;

  return grantedFor(permissions, modKey, path, method);
}

/** Does this tick list grant this request within the module? */
function grantedFor(permissions, modKey, path, method) {
  // Full access to the module.
  if (permissions.includes(modKey)) return true;

  // A member ticked before the Kit was split still has `guests:marketing`
  // (or full `guests`). Losing the Kit on deploy day is not an acceptable
  // migration, so both remain aliases for the whole marketing module.
  if (modKey === 'marketing' && (permissions.includes('guests:marketing') || permissions.includes('guests'))) {
    return true;
  }

  const verb = String(method || 'GET').toUpperCase();

  // A single FEATURE inside the area — "Reviews" without the rest of Guests.
  const feature = featureForPath(path);
  if (feature && permissions.includes(`${modKey}:${feature}`)) return true;

  // Opening the area covers every read in it.
  if (verb === 'GET' && permissions.includes(`${modKey}:view`)) return true;

  // A specific write power ticked on top.
  const mod = MODULE_BY_KEY.get(modKey);
  for (const action of mod?.actions || []) {
    if (!permissions.includes(`${modKey}:${action.key}`)) continue;
    for (const [m, rx] of action.match) {
      if (m === verb && rx.test(path)) return true;
    }
  }
  return false;
}

/** Keys retired by the marketing split but still honoured — see grantedFor. */
const LEGACY_PERMISSION_KEYS = ['guests:marketing'];

/** Drop anything that is not a real permission key, and de-duplicate. */
export function sanitizePermissions(input) {
  if (!Array.isArray(input)) return undefined;
  const valid = new Set([...ALL_PERMISSION_KEYS, ...LEGACY_PERMISSION_KEYS]);
  const clean = [...new Set(input.map((k) => String(k ?? '').trim()).filter((k) => valid.has(k)))];
  return clean.length ? clean : undefined;
}
