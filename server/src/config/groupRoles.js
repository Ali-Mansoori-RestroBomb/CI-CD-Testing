/**
 * Starter tick-lists for chain executives.
 *
 * These are SEEDS, copied when a member is created — not links. Editing a
 * preset later does not move existing members. At roughly five members per
 * chain, hand-adjusting one beats a linked model with its own CRUD and UI.
 *
 * `branchRole: 'custom'` is deliberate for every executive: it puts the #28
 * layer into strict allow-list mode inside the branch, so a route nobody
 * remembered to map is REFUSED rather than waved through. A built-in role
 * would inherit those unmapped paths instead.
 */

export const GROUP_ROLE_PRESETS = {
  ceo: {
    title: 'CEO',
    permissions: [
      'overview', 'reports', 'finance', 'finance:approve',
      'offers', 'offers:publish', 'operations', 'branches:enter',
      'bills', 'bills:manage',
    ],
    branchRole: 'owner',
    branchPermissions: [],   // an owner is unrestricted inside a branch
  },

  cfo: {
    title: 'CFO',
    permissions: [
      'overview',
      'finance', 'finance:approve',
      'reports:expenses', 'reports:payments', 'reports:sales', 'reports:export',
      'branches:enter',
    ],
    branchRole: 'custom',
    branchPermissions: ['reports', 'cash'],
  },

  cmo: {
    title: 'CMO',
    permissions: [
      'overview',
      'offers', 'offers:publish',
      'marketing', 'marketing:broadcast',
      'reports:offers', 'reports:discounts', 'reports:sales', 'reports:leaderboard',
      'branches:enter',
    ],
    branchRole: 'custom',
    branchPermissions: [
      // The Kit, minus the two powers that reconfigure it: unlinking the
      // Google Business account and rewriting Kit settings.
      'marketing:home', 'marketing:reviews', 'marketing:campaigns',
      'marketing:content', 'marketing:events', 'marketing:leads',
      'guests:customers', 'guests:reviews', 'guests:complaints', 'guests:whatsapp',
      'menu:offers', 'menu:banners',
      'reports:analytics',
    ],
  },

  coo: {
    title: 'COO',
    permissions: [
      'overview',
      'reports:sales', 'reports:leaderboard', 'reports:payments',
      // The chain-level counterpart to `ops` below. Without BOTH, a COO either
      // cannot see the Operations screen at all (missing this) or sees it and
      // gets 403 the moment they touch a branch (missing that) — the module
      // and the branch tick are two different layers and both are needed.
      'operations',
      'branches:enter',
      // Every branch's recurring bills on one calendar. `bills` sees and pays;
      // `bills:manage` adds/edits bills, skips a month and undoes a payment —
      // and is what makes a head-office payment approved straight away.
      'bills', 'bills:manage',
    ],
    branchRole: 'custom',
    // `aggregator` is its own module, so it has to be granted deliberately.
    // A COO needs pause/resume when the kitchen is underwater; nobody else
    // scoped to orders should inherit Swiggy/Zomato connect.
    // `ops` is what lets a COO assign work inside a branch and review what
    // comes back. Without it this allow-list 403s every /ops/* route, so the
    // whole assigned-tasks feature is unreachable for the one role it was
    // built for. Presets are SEEDS copied at member creation, not links —
    // adding it here does not move a COO who already exists.
    // `bills` lets a COO inside a branch open that branch's Bills page too.
    branchPermissions: ['orders', 'inventory', 'team', 'reports', 'aggregator', 'ops', 'bills'],
  },

  rnd: {
    title: 'R&D',
    permissions: [
      'overview',
      // `items` and `category` sales types are the whole job: which dishes
      // sell, where.
      'reports:sales',
      'branches:enter',
    ],
    branchRole: 'custom',
    branchPermissions: ['menu', 'inventory'],
  },
};

export const GROUP_ROLE_KEYS = Object.keys(GROUP_ROLE_PRESETS);
