/**
 * Permissions for the chain console (/api/v1/group/*).
 *
 * A deliberate SIBLING of config/modules.js rather than a reuse of it. The path
 * shapes genuinely differ — `/group/<area>/<sub>` against
 * `/restaurants/<rid>/<area>` — and one function serving both would be harder
 * to read than two that each do one thing.
 *
 * ── The critical difference from modules.js: this fails CLOSED ─────────────
 * Under /restaurants/* an unmapped path is ALLOWED, because the route's own
 * role gate still runs beneath it. Here the only gate is requireGroupContext,
 * which asks "are you in this group at all" — every member passes it. Failing
 * open would make any newly added group route readable by every executive.
 *
 * The cost is a mystery 403 when someone adds a route and forgets to map it,
 * which the drift guard in the test turns into a build failure instead.
 */

export const GROUP_MODULES = [
  {
    key: 'overview',
    label: 'Chain overview',
    hint: 'Consolidated summary across all branches',
    segments: [{ key: 'summary', label: 'Summary' }],
    actions: [],
  },
  {
    key: 'reports',
    label: 'Reports',
    hint: 'Sales, expenses, discounts, offers, leaderboard, payments',
    segments: [
      { key: 'sales', label: 'Sales' },
      { key: 'expenses', label: 'Expenses' },
      { key: 'discounts', label: 'Discounts' },
      { key: 'offers', label: 'Offer performance' },
      { key: 'leaderboard', label: 'Branch leaderboard' },
      { key: 'payments', label: 'Payments' },
      { key: 'export', label: 'Export to file' },
    ],
    actions: [],
  },
  {
    key: 'finance',
    label: 'Finance',
    hint: 'P&L, GST, cash position, expense approvals, targets',
    segments: [
      { key: 'pnl', label: 'Profit & loss' },
      { key: 'gst', label: 'GST' },
      { key: 'cash', label: 'Cash position' },
      { key: 'approvals', label: 'Expense approvals' },
      { key: 'targets', label: 'Targets' },
      // Segment key equals the literal path segment after /group/finance/ —
      // see groupFeatureForPath below — so `chain-suppliers`, not `suppliers`,
      // is what lets this tick cover GET .../chain-suppliers, .../suggestions
      // and .../:id/statement in one grant.
      { key: 'chain-suppliers', label: 'Suppliers & dues' },
      { key: 'purchases', label: 'Purchases' },
    ],
    actions: [
      {
        key: 'approve',
        label: 'Approve or reject expenses; pay and link suppliers',
        match: [
          ['POST', /^\/group\/finance\/approvals\/[^/]+\/[^/]+$/],
          ['POST', /^\/group\/finance\/chain-suppliers$/],
          ['PATCH', /^\/group\/finance\/chain-suppliers\/[^/]+$/],
          ['POST', /^\/group\/finance\/supplier-payments(\/preview|\/[^/]+\/(void|apply-advance))?$/],
        ],
      },
    ],
  },
  {
    key: 'operations',
    label: 'Operations',
    hint: 'Assign work into branches and see what came back',
    segments: [
      { key: 'tasks', label: 'Tasks' },
      { key: 'compliance', label: 'Compliance' },
      { key: 'awards', label: 'Awards' },
      { key: 'rules', label: 'Incentive rules' },
      { key: 'cases', label: 'Incentive cases' },
      { key: 'people', label: 'People report' },
    ],
    actions: [],
  },
  {
    key: 'marketing',
    label: 'Marketing',
    hint: 'Reviews, campaigns, content and leads across every branch',
    // `comingSoon` marks a key that governs NO mounted route. An owner ticking
    // it would believe they granted something; they granted nothing. The keys
    // stay declared — removing one would make the marketing module's own
    // routes unresolvable, and re-adding it later would silently widen every
    // existing wholesale grant — but the picker will not offer it and
    // `sanitizeGroupPermissions` will not store it.
    //
    // groupModulesGovernance.test.js computes the hollow set from the LIVE
    // router and asserts it matches these marks exactly, in both directions:
    // a fifth unbacked key fails the build, and so does a mark left on a key
    // that has since gained a route. Drop the flag when the route lands.
    segments: [
      { key: 'reviews', label: 'Reviews' },
      { key: 'campaigns', label: 'Campaigns', comingSoon: true },
      { key: 'content', label: 'Content calendar', comingSoon: true },
      { key: 'events', label: 'Events', comingSoon: true },
      { key: 'leads', label: 'Catering leads' },
      { key: 'status', label: 'Branch connection status' },
    ],
    actions: [
      {
        key: 'broadcast',
        label: 'Send campaigns to customers',
        // Nothing matches it this slice — the surface has no writes yet. The
        // key exists now so it is stable before anything can send, and so
        // granting "read the reviews" never quietly grants "message 2,500
        // people". Slice 2 adds the POST that this matches.
        comingSoon: true,
        match: [['POST', /^\/group\/marketing\/broadcasts$/]],
      },
    ],
  },
  {
    key: 'offers',
    label: 'Chain offers',
    hint: 'Create and toggle offers across branches',
    segments: [{ key: 'items', label: 'Browse branch menus' }],
    actions: [
      {
        key: 'publish',
        label: 'Create and toggle offers',
        match: [
          ['POST', /^\/group\/offers$/],
          ['PATCH', /^\/group\/offers\/toggle$/],
          // Reads nothing but must be a POST — the dish-name list is too long
          // for a query string, and every non-GET is treated as a write here.
          // Listed so `offers:publish` alone reaches the match preview for the
          // offer it is already allowed to publish; without this the role most
          // likely to use the preview is the one refused it.
          ['POST', /^\/group\/offers\/resolve-preview$/],
        ],
      },
    ],
  },
  {
    key: 'branches',
    label: 'Branches',
    hint: 'Open an individual branch dashboard',
    segments: [],
    actions: [
      { key: 'enter', label: 'Open a branch', match: [['POST', /^\/group\/branches\/[^/]+\/enter$/]] },
    ],
  },
  {
    key: 'bills',
    label: 'Bills',
    hint: 'Rent, electricity and other recurring bills across branches',
    // No segments. `groupFeatureForPath` reads the part after /group/bills/,
    // which is the branch id (or `attention`), never a fixed word — so a
    // `bills:bills` segment would be a tick that governs nothing, and the
    // hollow-tick guard in groupModulesGovernance.test.js refuses it.
    // `bills:view` already covers every read.
    segments: [],
    // `bills` alone is view + pay + edit this month's amount/date. Managing
    // the list (templates), skipping a month and undoing a payment are the
    // owner's powers on the outlet side, so here they need `bills:manage` on
    // top — holding the module wholesale does NOT include them, unlike every
    // other module. See `fullExcludesActions` in canAccessGroupPath.
    fullExcludesActions: true,
    actions: [
      {
        key: 'manage',
        label: 'Add or change bills, skip a month, undo a payment',
        match: [
          ['POST', /^\/group\/bills\/[^/]+\/templates(\/[^/]+\/archive)?$/],
          ['PATCH', /^\/group\/bills\/[^/]+\/templates\/[^/]+$/],
          ['POST', /^\/group\/bills\/[^/]+\/occurrences\/[^/]+\/(skip|unpay)$/],
        ],
      },
    ],
  },
];

const MODULE_BY_KEY = new Map(GROUP_MODULES.map((m) => [m.key, m]));

/**
 * Strip the query string and collapse repeated slashes, ONCE, before either
 * the OWNER_ONLY regex test or the parts-based module lookup sees the path.
 *
 * `groupModuleForPath` derived its module from `split('/').filter(Boolean)`,
 * which already tolerates `/group//finance/...` — but the OWNER_ONLY regexes
 * ran against the raw (unnormalised) path, so `/group//finance/targets/<id>/decision`
 * failed the OWNER_ONLY match while still resolving to the `finance` module,
 * and `canAccessGroupPath` returned true for a CFO on an owner-only route.
 * Normalising here, ahead of both checks, is what keeps them from disagreeing.
 */
function normalizeGroupPath(pathname) {
  return String(pathname || '').split('?')[0].replace(/\/{2,}/g, '/');
}

/**
 * Every key an admin may store.
 *
 * `branches` and `offers` get no `:view` key: the branch list rides on
 * GET /group/me (always allowed) and the offers list is covered by
 * `offers:view` only because GET /group/offers genuinely exists. A key that
 * governs no real path would be a tick that enforces nothing, which is worse
 * than no tick at all — the admin would believe they had restricted something.
 */
export const ALL_GROUP_PERMISSION_KEYS = GROUP_MODULES.flatMap((m) => [
  m.key,
  ...(m.key === 'branches' ? [] : [`${m.key}:view`]),
  ...m.segments.map((sg) => `${m.key}:${sg.key}`),
  ...m.actions.map((a) => `${m.key}:${a.key}`),
]);

/** Paths every signed-in member reaches regardless of ticks. */
const ALWAYS_ALLOWED = [
  /^\/group\/me$/,               // console bootstrap — gating it blanks the app
  /^\/group\/me\/password$/,     // changing your OWN credentials is not a chain power
  /^\/group\/resume$/,           // leaving a branch must never be blocked
];

/**
 * The chain owner's alone — never grantable to an executive by any tick.
 *
 * Managing members is deliberately NOT a permission. If it were, a CFO holding
 * it could create a second account for themselves on the CEO preset, which is
 * a straight escalation and precisely the bug class this feature has already
 * produced twice. Owner-only is the only shape that cannot be turned into
 * self-promotion.
 *
 * The pure group owner never reaches this check at all — enforceGroupPermissions
 * returns early for anyone who is not a chain member — so listing a path here
 * means "executives refused, owner unaffected".
 */
const OWNER_ONLY = [
  /^\/group\/members(\/|$)/,
  // The record of who holds power belongs to the person who grants it. Same
  // tier as member management, and for the same reason.
  /^\/group\/history(\/|$)/,
  // Deciding a target is the owner's alone. Deliberately NOT `finance:approve`:
  // the CFO holds that for expenses, so reusing it would let them approve their
  // own proposals. Only the id-bearing paths are listed — /group/finance/targets
  // itself stays on the `finance` module so a CFO can read and propose.
  //
  // `[^/]*`, not `[^/]+`: a `+` requires a non-empty id segment, so a mangled
  // double-slash path (`/group/finance/targets//decision` — the id segment
  // empty) slipped past this regex and resolved to the `finance` module
  // instead of OWNER_ONLY. Not exploitable — Express's own `:tid` matcher
  // and requireChainOwner both still refuse it — but this gate should not
  // depend on either of those to be correct on its own. Matches the shape
  // `/group/members(\/|$)` and `/group/history(\/|$)` already use above,
  // which have the same property because they have no id segment to guard.
  /^\/group\/finance\/targets\/[^/]*(\/|$)/,
];

/**
 * Mapped so the drift guard is satisfied, absent from ALL_GROUP_PERMISSION_KEYS
 * so it can never be ticked. Governed in fact, ungrantable by construction.
 */
export const OWNER_ONLY_MODULE = 'chain-owner';

/**
 * Which module governs this path, or null if none does.
 *
 * Unlike modules.js, null here means REFUSED (see the file header).
 */
export function groupModuleForPath(pathname) {
  const path = normalizeGroupPath(pathname);
  const parts = path.split('/').filter(Boolean);
  if (parts[0] !== 'group' || !parts[1]) return null;
  if (OWNER_ONLY.some((rx) => rx.test(path))) return OWNER_ONLY_MODULE;
  const area = parts[1];
  if (area === 'summary') return 'overview';
  if (MODULE_BY_KEY.has(area)) return area;
  return null;
}

/** The sub-area inside the module, e.g. "pnl" for /group/finance/pnl. */
function groupFeatureForPath(pathname) {
  const parts = normalizeGroupPath(pathname).split('/').filter(Boolean);
  if (parts[1] === 'summary') return 'summary';
  // /group/reports/export/:report needs the underlying report key too.
  if (parts[1] === 'reports' && parts[2] === 'export') return 'export';
  // `people.csv` is the export of the `people` segment, not a segment of its own.
  return parts[2]?.replace(/\.csv$/, '') || null;
}

/** @returns {boolean} may a member holding `permissions` make this request? */
export function canAccessGroupPath(permissions, pathname, method = 'GET') {
  const path = normalizeGroupPath(pathname);
  if (ALWAYS_ALLOWED.some((rx) => rx.test(path))) return true;
  // Before the tick check, not after: no list of ticks can ever open these.
  if (OWNER_ONLY.some((rx) => rx.test(path))) return false;
  if (!Array.isArray(permissions) || permissions.length === 0) return false;

  const modKey = groupModuleForPath(path);
  if (!modKey) return false;                       // unmapped ⇒ refused

  const verb = String(method || 'GET').toUpperCase();
  const mod = MODULE_BY_KEY.get(modKey);

  // A write action ticked on top of a narrower grant.
  for (const action of mod?.actions || []) {
    if (!permissions.includes(`${modKey}:${action.key}`)) continue;
    for (const [m, rx] of action.match) {
      if (m === verb && rx.test(path)) return true;
    }
  }

  // Writes need either full module access or an explicit action key. Holding
  // the module wholesale is the only blanket write grant — except on a module
  // marked `fullExcludesActions` (bills), where a write one of its actions
  // matches needs that action's key even with the module held. That is what
  // lets `bills` mean "see and pay" while `bills:manage` stays a separate
  // power, the shape the chain payment approval rule is decided on.
  const isWrite = verb !== 'GET' && verb !== 'HEAD';
  if (isWrite) {
    if (mod?.fullExcludesActions
      && (mod.actions || []).some((a) => a.match.some(([m, rx]) => m === verb && rx.test(path)))) {
      return false;
    }
    return permissions.includes(modKey);
  }

  if (permissions.includes(modKey)) return true;
  if (permissions.includes(`${modKey}:view`)) return true;

  const feature = groupFeatureForPath(path);
  if (feature && permissions.includes(`${modKey}:${feature}`)) {
    // Exporting is two powers: the right to export AND the right to the
    // report being exported.
    if (feature === 'export') {
      const parts = path.split('/').filter(Boolean);
      const report = parts[3];
      return !report || permissions.includes(`${modKey}:${report}`);
    }
    return true;
  }
  return false;
}

/** Every key marked `comingSoon` — grantable in shape, backed by nothing. */
const COMING_SOON_KEYS = new Set(
  GROUP_MODULES.flatMap((m) => [
    ...(m.segments || []).filter((s) => s.comingSoon).map((s) => `${m.key}:${s.key}`),
    ...(m.actions || []).filter((a) => a.comingSoon).map((a) => `${m.key}:${a.key}`),
  ]),
);

/** Drop anything that is not a real key, and de-duplicate. */
export function sanitizeGroupPermissions(input) {
  if (!Array.isArray(input)) return undefined;
  const valid = new Set(ALL_GROUP_PERMISSION_KEYS);
  const clean = [
    ...new Set(
      input
        .map((k) => String(k ?? '').trim())
        // A permission for a feature that does not exist should be something
        // the database cannot hold, not merely something the UI declines to
        // offer — the picker is not the only writer of this field.
        .filter((k) => valid.has(k) && !COMING_SOON_KEYS.has(k)),
    ),
  ];
  return clean.length ? clean : undefined;
}
