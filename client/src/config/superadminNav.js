// client/src/config/superadminNav.js
import {
  IconDashboard, IconShoppingBag, IconLayers, IconUpsell,
  IconComplaints, IconSupport, IconNotifications, IconRoute, IconTeam,
  IconCreditCard, IconChart, IconReports, IconBolt, IconAggregator,
  IconConnect,
} from '../components/icons/index.jsx';

/**
 * The single source of truth for superadmin navigation.
 *
 * Path, label, icon, group, required permission and mobile rank all live on one
 * record. The sidebar, the mobile tab bar and the route guard read from here,
 * which is what stops the four-files-that-drift problem: six destinations
 * shipped with no icon (invisible in the collapsed rail) and two routes were
 * reachable only by typing the URL.
 *
 * `mobileRank`: lower sorts first; absent means "never a phone tab". Ranks are
 * a single global ordering (see below) and must remain unique across the entire
 * registry — collisions silently break tab selection for roles that span groups.
 * Tabs are derived per role by filtering on permission then taking the top N,
 * so support and sales get different tabs from one list with no per-role arrays
 * to drift.
 *
 * `navHidden`: the entry exists purely so `canAccess` (and the registry↔router
 * tests) know about a route — it never renders in the sidebar or the mobile tab
 * bar. Use this for "create" pages that were deliberately pulled off the nav
 * (spec §1.2: they live as a primary button on their list page instead) but
 * still need a permission to be reachable by a route guard. Without an entry —
 * hidden or not — a path prefix-matches nothing and `canAccess` denies everyone,
 * including root (see `/superadmin/marketing-kits/new`, fixed here after
 * shipping with no registry entry at all).
 */
export const SUPERADMIN_NAV = [
  { to: '/superadmin', label: 'Command Center', icon: IconDashboard, group: 'Overview', permission: 'dashboard', mobileRank: 10 },

  { to: '/superadmin/restaurants', label: 'Restaurants', icon: IconShoppingBag, group: 'Stores', permission: 'restaurants', mobileRank: 40 },
  { to: '/superadmin/restaurants/new', permission: 'restaurants', navHidden: true },
  // Array permission = any-of. Sales holds only `onboarding`; support holds `restaurants`.
  // Also gates /restaurants/quick/:id/menu by prefix.
  { to: '/superadmin/restaurants/quick', label: 'Quick create', icon: IconShoppingBag, group: 'Stores', permission: ['onboarding', 'restaurants'] },
  { to: '/superadmin/groups', label: 'Chains', icon: IconLayers, group: 'Stores', permission: 'restaurants' },
  { to: '/superadmin/marketing-kits/leads', label: 'Kit Upsell Leads', icon: IconUpsell, group: 'Stores', permission: 'restaurants' },
  { to: '/superadmin/marketing-kits/new', permission: 'restaurants', navHidden: true },

  { to: '/superadmin/support', label: 'Support Queue', icon: IconSupport, group: 'Support', permission: 'support_queue', mobileRank: 20 },
  // No mobileRank: the support tab slot stays with the queue; ranks must be globally unique.
  { to: '/superadmin/support-chat', label: 'Support Chat', icon: IconSupport, group: 'Support', permission: 'support_chat' },
  { to: '/superadmin/complaints', label: 'Complaints', icon: IconComplaints, group: 'Support', permission: 'complaints', mobileRank: 70 },
  { to: '/superadmin/alerts', label: 'Alerts', icon: IconNotifications, group: 'Support', permission: 'alerts', mobileRank: 30 },

  { to: '/superadmin/pipeline', label: 'Pipeline', icon: IconRoute, group: 'Growth', permission: 'leads', mobileRank: 50 },
  // /superadmin/leads is deliberately absent: LeadsPage.jsx is a 5-line
  // <Navigate to="/superadmin/pipeline" replace /> stub, kept (outside
  // SuperadminLayout, see App.jsx) only so old links/bookmarks still resolve.
  // A registry entry here would show "Leads" and "Pipeline" as two sidebar
  // rows landing on the same page, both with IconTeam, and "Leads" would eat
  // a mobile tab slot it can never actually render as active.

  { to: '/superadmin/payments', label: 'Payments', icon: IconCreditCard, group: 'Money', permission: 'payments' },
  { to: '/superadmin/revenue', label: 'Revenue', icon: IconChart, group: 'Money', permission: 'revenue' },

  { to: '/superadmin/finder-insights', label: 'Finder Insights', icon: IconReports, group: 'Insights', permission: 'finder_analytics' },

  { to: '/superadmin/system-health', label: 'System Health', icon: IconBolt, group: 'Platform', permission: 'platform_health' },
  { to: '/superadmin/aggregator/health', label: 'Aggregator Health', icon: IconAggregator, group: 'Platform', permission: 'platform_health' },
  { to: '/superadmin/whatsapp', label: 'WhatsApp', icon: IconConnect, group: 'Platform', permission: 'platform_health' },
  // Audit Log is deliberately absent until its page exists (Phase 3). A registry
  // entry with no route would fall through to the catch-all redirect and bounce
  // the admin to /login — a worse failure than the missing page it advertises.

  { to: '/superadmin/admins', label: 'Admins', icon: IconTeam, group: 'Admin', permission: 'admin_management' },
];

/** Group render order. Groups absent from a user's permissions are dropped. */
const GROUP_ORDER = ['Overview', 'Stores', 'Support', 'Growth', 'Money', 'Insights', 'Platform', 'Admin'];

function hasPermission(user, permission) {
  if (!user) return false;
  if (user.role === 'root') return true;
  const held = user.permissions || [];
  // An array means any-of.
  return Array.isArray(permission) ? permission.some((p) => held.includes(p)) : held.includes(permission);
}

/**
 * Entries this user may reach, in registry order, excluding `navHidden` ones.
 * Only feeds the two nav-rendering functions below — `canAccess` reads
 * `SUPERADMIN_NAV` directly so hidden entries (create pages with no sidebar
 * link) still gate access correctly.
 */
function visibleEntriesForUser(user) {
  return SUPERADMIN_NAV.filter((e) => !e.navHidden && hasPermission(user, e.permission));
}

/** Grouped nav for AppLayout's `sidebarGroups` prop. Never emits an empty group. */
export function navGroupsForUser(user) {
  const allowed = visibleEntriesForUser(user);
  return GROUP_ORDER
    .map((section) => ({
      section,
      links: allowed
        .filter((e) => e.group === section)
        .map(({ to, label, icon }) => ({ to, label, icon })),
    }))
    .filter((g) => g.links.length > 0);
}

/** Up to `max` phone tabs, chosen by mobileRank among what this user may reach. */
export function mobileTabsForUser(user, max = 4) {
  return visibleEntriesForUser(user)
    .filter((e) => e.mobileRank != null)
    .sort((a, b) => a.mobileRank - b.mobileRank)
    .slice(0, max)
    .map(({ to, label, icon }) => ({ to, label, icon }));
}

/**
 * Whether this user may reach a path — used by the route guard.
 *
 * Uses longest-prefix matching for specific entries: `/superadmin/restaurants/123`
 * inherits its permission from the parent `/superadmin/restaurants` entry (no
 * detail-route entry exists for it). `/superadmin/restaurants/new` has its own
 * exact, `navHidden` entry instead — a bare "new" segment would otherwise
 * prefix-match nothing (`marketing-kits/new` has no `marketing-kits` ancestor
 * entry at all) and silently deny everyone, including root. The `/superadmin`
 * root entry matches only its exact path, never as an ancestor — this is the
 * feature: unmapped paths are denied, and a new route must be added to the
 * registry to become reachable. Registry omission fails loudly (false) rather
 * than silently (fallback to dashboard).
 */
export function canAccess(user, path) {
  // Find all matching entries: exact match or path starts with entry + '/'
  // Special case: the `/superadmin` root entry only matches exactly, not as ancestor
  const matches = SUPERADMIN_NAV.filter((e) => {
    if (path === e.to) return true; // Exact match always works
    if (e.to === '/superadmin') return false; // Root entry never matches as ancestor
    return path.startsWith(e.to + '/'); // Other entries match as prefix
  });
  // No matches at all
  if (matches.length === 0) return false;
  // Longest prefix wins (sort by to length descending, take first)
  const entry = matches.sort((a, b) => b.to.length - a.to.length)[0];
  return hasPermission(user, entry.permission);
}

/**
 * Where the route guard sends an admin who typed a path they cannot reach:
 * the first visible destination they hold, in registry order — the Command
 * Center for anyone with `dashboard`. Null when nothing is reachable, so the
 * guard renders a notice instead of redirecting in a loop.
 */
export function homePathForUser(user) {
  const first = visibleEntriesForUser(user)[0];
  return first ? first.to : null;
}
