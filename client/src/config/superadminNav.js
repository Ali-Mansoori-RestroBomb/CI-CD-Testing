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
 */
export const SUPERADMIN_NAV = [
  { to: '/superadmin', label: 'Command Center', icon: IconDashboard, group: 'Overview', permission: 'dashboard', mobileRank: 10 },

  { to: '/superadmin/restaurants', label: 'Restaurants', icon: IconShoppingBag, group: 'Stores', permission: 'restaurants', mobileRank: 40 },
  { to: '/superadmin/groups', label: 'Chains', icon: IconLayers, group: 'Stores', permission: 'restaurants' },
  { to: '/superadmin/marketing-kits/leads', label: 'Kit Upsell Leads', icon: IconUpsell, group: 'Stores', permission: 'restaurants' },

  { to: '/superadmin/support', label: 'Support Queue', icon: IconSupport, group: 'Support', permission: 'support_queue', mobileRank: 20 },
  { to: '/superadmin/complaints', label: 'Complaints', icon: IconComplaints, group: 'Support', permission: 'complaints', mobileRank: 70 },
  { to: '/superadmin/alerts', label: 'Alerts', icon: IconNotifications, group: 'Support', permission: 'alerts', mobileRank: 30 },

  { to: '/superadmin/pipeline', label: 'Pipeline', icon: IconRoute, group: 'Growth', permission: 'leads', mobileRank: 50 },
  { to: '/superadmin/leads', label: 'Leads', icon: IconTeam, group: 'Growth', permission: 'leads', mobileRank: 60 },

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
  return (user.permissions || []).includes(permission);
}

/** Entries this user may reach, in registry order. */
function entriesForUser(user) {
  return SUPERADMIN_NAV.filter((e) => hasPermission(user, e.permission));
}

/** Grouped nav for AppLayout's `sidebarGroups` prop. Never emits an empty group. */
export function navGroupsForUser(user) {
  const allowed = entriesForUser(user);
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
  return entriesForUser(user)
    .filter((e) => e.mobileRank != null)
    .sort((a, b) => a.mobileRank - b.mobileRank)
    .slice(0, max)
    .map(({ to, label, icon }) => ({ to, label, icon }));
}

/**
 * Whether this user may reach a path — used by the route guard.
 *
 * Uses longest-prefix matching for specific entries: `/superadmin/restaurants/123`
 * and `/superadmin/restaurants/new` both inherit permissions from the
 * `/superadmin/restaurants` entry. The `/superadmin` root entry matches only its
 * exact path, never as an ancestor — this is the feature: unmapped paths are
 * denied, and a new route must be added to the registry to become reachable.
 * Registry omission fails loudly (false) rather than silently (fallback to dashboard).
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
