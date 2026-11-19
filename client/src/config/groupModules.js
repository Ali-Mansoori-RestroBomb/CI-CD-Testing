/**
 * Chain-console tick-boxes a superadmin can grant a chain executive.
 *
 * Mirrors server/src/config/groupModules.js — the SERVER is the source of
 * truth and enforces these; this copy exists only to draw the boxes. It
 * drops the server file's `match` regexes (route-matching is a server-only
 * concern) and keeps the key/label/hint/segments/actions shape that
 * ModuleAccessPicker already knows how to render for the restaurant modules.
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
      { key: 'chain-suppliers', label: 'Suppliers & dues' },
      { key: 'purchases', label: 'Purchases' },
    ],
    actions: [
      { key: 'approve', label: 'Approve or reject expenses; pay and link suppliers' },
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
    // `comingSoon` marks a key that governs no route on the server. Mirrored
    // from server/src/config/groupModules.js, where the reasoning lives; the
    // drift guard in __tests__/groupModules.test.js carries the flag in its
    // projection, so setting it on one side only fails the build.
    segments: [
      { key: 'reviews', label: 'Reviews' },
      { key: 'campaigns', label: 'Campaigns', comingSoon: true },
      { key: 'content', label: 'Content calendar', comingSoon: true },
      { key: 'events', label: 'Events', comingSoon: true },
      { key: 'leads', label: 'Catering leads' },
      { key: 'status', label: 'Branch connection status' },
    ],
    actions: [
      { key: 'broadcast', label: 'Send campaigns to customers', comingSoon: true },
    ],
  },
  {
    key: 'offers',
    label: 'Chain offers',
    hint: 'Create and toggle offers across branches',
    segments: [{ key: 'items', label: 'Browse branch menus' }],
    actions: [
      { key: 'publish', label: 'Create and toggle offers' },
    ],
  },
  {
    key: 'branches',
    label: 'Branches',
    hint: 'Open an individual branch dashboard',
    segments: [],
    actions: [
      { key: 'enter', label: 'Open a branch' },
    ],
  },
  {
    key: 'bills',
    label: 'Bills',
    hint: 'Rent, electricity and other recurring bills across branches',
    segments: [],
    actions: [
      { key: 'pay', label: "Mark bills paid and change one month's amount or date" },
      { key: 'manage', label: 'Add or change bills, skip a month, undo a payment' },
    ],
  },
];

export const GROUP_MODULE_KEYS = GROUP_MODULES.map((m) => m.key);

export const ALL_GROUP_PERMISSION_KEYS = GROUP_MODULES.flatMap((m) => [
  m.key,
  ...(m.key === 'branches' ? [] : [`${m.key}:view`]),
  ...m.segments.map((sg) => `${m.key}:${sg.key}`),
  ...(m.actions || []).map((a) => `${m.key}:${a.key}`),
]);
