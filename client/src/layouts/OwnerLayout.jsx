import { useState, useEffect, useCallback, useMemo } from 'react';
import { useLocation, useNavigate, Navigate } from 'react-router-dom';
import axios from '../api/axiosInstance.js';
import ProtectedOwner from '../components/ProtectedOwner.jsx';
import AppLayout from '../components/ui/AppLayout.jsx';
import BillRequestAlert from '../components/BillRequestAlert.jsx';
import CashDrawerReminderModal from '../components/CashDrawerReminderModal.jsx';
import InventoryUnlockPrompt from '../components/owner/InventoryUnlockPrompt.jsx';
import PushNotificationPrompt from '../components/PushNotificationPrompt.jsx';
import NotificationBell from '../components/notifications/NotificationBell.jsx';
import NotificationTicker from '../components/notifications/NotificationTicker.jsx';
import { useNotifications } from '../hooks/useNotifications.js';
import { useWakeLock } from '../hooks/useWakeLock.js';
import PlanExpiryBanner from '../components/PlanExpiryBanner.jsx';
import GroupBanner from '../components/group/GroupBanner.jsx';
import AskSpotlight from '../components/owner/AskSpotlight.jsx';
import GlobalVoiceMic from '../components/sling/GlobalVoiceMic.jsx';
import VoiceDraftCard from '../components/sling/VoiceDraftCard.jsx';
import { voiceAgentOn } from '../pages/owner/voice/voiceGate.js';
import { serverDraftOn } from '../pages/owner/voice/serverDraft.js';
import AskPanel from '../components/owner/AskPanel.jsx';
import AgentStatusPill from '../components/owner/AgentStatusPill.jsx';
import PrinterModeMigrationBanner from '../components/owner/PrinterModeMigrationBanner.jsx';
import SlingBubble from '../components/sling/SlingBubble.jsx';
import PrintFailureBanner from '../components/PrintFailureBanner.jsx';
import SupportChatWidget from '../components/support/SupportChatWidget.jsx';
import { RestaurantProvider } from '../context/RestaurantContext.jsx';
import ShortcutsPanel from '../components/owner/ShortcutsPanel.jsx';
import useGoToShortcuts from '../hooks/useGoToShortcuts.js';
import { loadCustom, buildKeyMap } from '../utils/shortcuts.js';
import { kitchenDisplayEnabled } from '../utils/kitchenDisplay.js';
import { useAuthStore } from '../store/authStore.js';
import { hasPlanFeature, getSegmentPlanName } from '../config/plans.js';
import { canAccessNavPath } from '../config/modules.js';
import { getLabels } from '../utils/labels.js';


/** Marketing-tier owners see ONLY the Marketing Kit surface (spec: tier-slimmed panel, upsell inside). */
const MARKETING_NAV_GROUPS = [
  { section: 'Marketing', links: [
    { to: '/marketing-kit', label: 'Home', roles: ['owner', 'manager'] },
    { to: '/marketing-kit/reviews', label: 'Reviews', roles: ['owner', 'manager'] },
    { to: '/marketing-kit/campaigns', label: 'Campaigns', roles: ['owner', 'manager'] },
    { to: '/marketing-kit/content', label: 'Content', roles: ['owner', 'manager'] },
    { to: '/customers', label: 'Customers', roles: ['owner', 'manager'] },
    { to: '/marketing-kit/redeem', label: 'Redeem', roles: ['owner', 'manager', 'supervisor', 'cashier'] },
  ]},
  { section: 'Setup', links: [
    { to: '/menu', label: 'Menu', roles: ['owner', 'manager'] },
    { to: '/marketing-kit/settings', label: 'Settings', roles: ['owner', 'manager'] },
  ]},
];

const NAV_GROUPS = [
  { section: 'Live', links: [
    { to: '/dashboard', label: 'Dashboard', roles: ['owner', 'manager'] },
    { to: '/kitchen', label: 'Kitchen', cafeLabel: 'Pickup Board', cloudLabel: 'KDS', qsrLabel: 'Token Board', roles: ['owner', 'manager', 'supervisor', 'kitchen'] },
    { to: '/prep-today', label: "Today's prep", feature: 'inventory', roles: ['owner', 'manager'] },
    // `hideForSpotMapOrdering`: with that flag on, SpotMapRouteGate makes Fast POS
    // BE the spot map, so this legacy screen is the same floor shown twice under
    // two names. Cafe/QSR never hit this rule (their segment already hides the
    // link) — it exists for a restro-segment outlet switched onto spot-map
    // ordering, which was left with both "Spot map" and "Fast POS" in the nav.
    { to: '/table-map', label: 'Table map', cafeLabel: 'Spot map', hideForCafe: true, hideForCloudKitchen: true, hideForQsr: true, hideForCounterToken: true, hideForSpotMapOrdering: true, roles: ['owner', 'manager', 'supervisor', 'cashier', 'captain'] },
    { to: '/take-order', cafeTo: '/qsr-pos', label: 'Take order', cafeLabel: 'Fast POS', cloudLabel: 'New order', hideForQsr: true, roles: ['owner', 'manager', 'supervisor', 'cashier', 'captain'] },
    { to: '/orders', label: 'Orders', roles: ['owner', 'manager', 'supervisor', 'captain'] },
    // The queue used to live inside Table map, which is hidden for cafe — so a cafe
    // on Growth+ held the `waitlist` feature with no way to reach it. Deliberately
    // NOT segment-gated: an outlet on any segment can be given the standalone page
    // by flipping the flag, without another code change.
    { to: '/waitlist', label: 'Waitlist', feature: 'waitlist', flag: 'cafeWaitlist', roles: ['owner', 'manager', 'supervisor', 'cashier'] },
    { to: '/cash-register', label: 'Cash Register', feature: 'shiftReports', roles: ['owner', 'manager', 'cashier', 'supervisor'] },
    // Same role list as the server's requireOpsAccess (server/src/middleware/auth.middleware.js) —
    // building a checklist is owner/manager work, but DOING it is not. Flag-gated
    // (see the `flag: 'ops'` filter below): new feature, ships dark, Sip & Kush first.
    //
    // `notLanding` (task-7 review, Important 3): an accountant has no other
    // link in this Live section, so before this flag existed, Live simply had
    // zero links for that role and vanished from the sidebar entirely —
    // `landingPathFor` fell through to the next non-empty group (Business,
    // `/reports`). Once ops is flagged on for that outlet, Live gains this one
    // link, becomes group[0] again, and `/ops` becomes its ONLY link — so
    // flipping a per-outlet pilot flag silently relocated the accountant's
    // home screen from Business to Ops. `notLanding` tells `landingPathFor`
    // to keep walking past this link when picking a destination, while
    // leaving it fully visible (and clickable) in both the sidebar and the
    // mobile tab bar. See `landingPathFor` below and
    // `opsNavFlag.test.jsx`'s landing-path-stability tests.
    { to: '/ops', label: 'Ops', flag: 'ops', notLanding: true, roles: ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'] },
    // Every role, because every person who talks to Chotu needs a voiceprint —
    // a chef most of all, and a chef cannot open Settings. notLanding for the
    // same reason Ops carries it: this must never become somebody's home screen.
    { to: '/voice-enroll', label: 'Chotu voice', flag: ['posVoiceBiometric', 'posVoiceSpine'], notLanding: true, roles: ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain'] },
  ]},
  // #215: Chotu sits right after Live because that is when you look at him — during
  // service, not when reviewing the business. Gated on the per-outlet flag, so a
  // store without Chotu sees no empty section.
  { section: 'Chotu', links: [
    { to: '/chotu', label: 'Notebook', flag: 'chotuNotes', roles: ['owner', 'manager'] },
  ] },
  { section: 'Menu & Spots', cafeSection: 'Menu & Spots', cloudSection: 'Menu', qsrSection: 'Menu & Counter', links: [
    { to: '/menu', label: 'Menu', roles: ['owner', 'manager'] },
    { to: '/menu/upsell', label: 'Waiter upsell', cafeLabel: 'Counter upsell', hideForQsr: true, feature: 'upsell', roles: ['owner', 'manager'] },
    { to: '/menu/intelligence', label: 'Menu Intelligence', feature: 'analytics', roles: ['owner', 'manager'] },
    { to: '/menu/service-slots', label: 'Service slots', cafeLabel: 'Shift hours', roles: ['owner', 'manager'] },
    { to: '/offers', label: 'Offers', roles: ['owner', 'manager'] },
    { to: '/tables', label: 'Tables', cafeLabel: 'Spots', qsrLabel: 'Counter', hideForCloudKitchen: true, roles: ['owner', 'manager', 'cashier'] },
  ]},
  { section: 'Business', links: [
    { to: '/analytics', label: 'Analytics', feature: 'analytics', roles: ['owner'] },
    { to: '/menu-doctor', label: 'Menu Doctor', feature: 'menuMatrix', roles: ['owner'] },
    { to: '/inventory', label: 'Inventory', feature: 'inventory', roles: ['owner', 'manager', 'cashier'] },
    // Slice 4's register. Gated on `dailyRegisterV2` so it stays dark for every
    // outlet still on the legacy tab, which reaches it through Inventory instead.
    { to: '/daily-stock', label: 'Daily register', flag: 'dailyRegisterV2', feature: 'inventory', notLanding: true, roles: ['owner', 'manager', 'cashier'] },
    { to: '/reports', label: 'Reports', roles: ['owner', 'manager', 'accountant'] },
    { to: '/expenses', label: 'Expenses & Withdrawal', roles: ['owner', 'manager', 'cashier', 'supervisor', 'accountant'] },
    { to: '/bills', label: 'Bills', flag: 'utilityBills', roles: ['owner', 'manager'] },
    { to: '/payments', label: 'Payments', feature: 'onlinePayments', roles: ['owner'] },
  ]},
  { section: 'Team', links: [
    { to: '/staff', label: 'Team', roles: ['owner', 'manager'] },
    { to: '/riders', label: 'Riders', feature: 'delivery', roles: ['owner', 'manager'] },
    // `feature` is the plan gate (Growth+), `flag` the per-outlet switch — both
    // must be on, matching the server, where requirePlanFeature('hr') and
    // requireHrFlag both sit in front of every /hr/* route. New feature, ships
    // dark, Sip & Kush first.
    { to: '/hr/attendance', label: 'Attendance', feature: 'hr', flag: 'hrms', roles: ['owner', 'manager'] },
    { to: '/hr/people', label: 'People', feature: 'hr', flag: 'hrms', roles: ['owner', 'manager'] },
    { to: '/hr/adjustments', label: 'Adjustments', feature: 'hr', flag: 'hrms', roles: ['owner', 'manager'] },
    // Staff-app leave + advance requests; how an owner decides when the outlet has no manager.
    // Requests are only raised from the staff app, so it needs flags.staffApp too.
    { to: '/hr/requests', label: 'Requests', feature: 'hr', flag: ['hrms', 'staffApp'], roles: ['owner', 'manager'] },
    // Owner-only, unlike its three neighbours: the server refuses a manager on
    // every payroll endpoint including the GETs, because each line carries a
    // wage and `hr:view` cannot hide a column.
    { to: '/hr/payroll', label: 'Payroll', feature: 'hr', flag: 'hrms', roles: ['owner'] },
  ]},
  { section: 'Guests', links: [
    { to: '/customers', label: 'Customers', roles: ['owner', 'manager'] },
    { to: '/reviews', label: 'Reviews', roles: ['owner', 'manager'] },
    { to: '/complaints', label: 'Complaints', roles: ['owner', 'manager'] },
    { to: '/support', label: 'Help & Support', roles: ['owner', 'manager'] },
    { to: '/marketing', label: 'Marketing', feature: 'push', roles: ['owner', 'manager'] },
  ]},
  { section: 'Marketing Kit', links: [
    { to: '/marketing-kit', label: 'Kit home', feature: 'marketingKit', roles: ['owner', 'manager'] },
    { to: '/marketing-kit/reviews', label: 'Google reviews', feature: 'marketingKit', roles: ['owner', 'manager'] },
    { to: '/marketing-kit/campaigns', label: 'Campaigns', feature: 'marketingKit', roles: ['owner', 'manager'] },
    { to: '/marketing-kit/content', label: 'Content', feature: 'marketingKit', roles: ['owner', 'manager'] },
    { to: '/marketing-kit/redeem', label: 'Redeem rewards', feature: 'marketingKit', roles: ['owner', 'manager', 'supervisor', 'cashier'] },
    { to: '/marketing-kit/settings', label: 'Kit settings', feature: 'marketingKit', roles: ['owner', 'manager'] },
  ]},
  { section: 'QSR', segment: 'qsr', links: [
    { to: '/qsr-pos', label: 'Fast POS', feature: 'fastPos', roles: ['owner', 'manager', 'supervisor', 'cashier', 'captain'] },
    { to: '/ordering-flow', label: 'Ordering flow', feature: 'decisionTree', roles: ['owner', 'manager'] },
    { to: '/combo-templates', label: 'Combo templates', feature: 'buildYourCombo', roles: ['owner', 'manager'] },
  ]},
  { section: 'Settings', links: [
    { to: '/settings', label: 'Settings', roles: ['owner', 'manager'] },
    { to: '/launchpad', label: 'Setup Guide', roles: ['owner', 'manager'] },
    { to: '/captain', label: 'Room service', feature: 'roomService', roles: ['owner', 'manager', 'captain'], hideForCafe: true, hideForCloudKitchen: true },
    { to: '/rooms', label: 'Rooms', feature: 'roomService', roles: ['owner', 'manager'], hideForCafe: true, hideForCloudKitchen: true },
    { to: '/room-orders', label: 'Room orders', feature: 'roomService', roles: ['owner', 'manager'], hideForCafe: true, hideForCloudKitchen: true },
    { to: '/aggregator', label: 'Aggregator', feature: 'aggregatorSync', roles: ['owner', 'manager'] },
    { to: '/connect/import', label: 'Connect your POS', roles: ['owner', 'manager'] },
  ]},
];

/**
 * The role given to members on a from-scratch role preset (#28).
 *
 * It deliberately matches none of the `roles` lists below — there is no
 * built-in role underneath it. Filtering on it the ordinary way therefore
 * removed every link and left the member staring at an empty app, so it gets
 * the allow-list treatment instead: anything not owner-only, gated purely by
 * their ticks. That mirrors requireRestaurantRole + enforceModulePermissions,
 * which is what the server will actually let them through.
 */
const CUSTOM_ROLE = 'custom';

/**
 * Roles pinned to one corner of the app — they never get the owner dashboard.
 *
 * The value is where they land; what they may OPEN is derived from the sidebar
 * at render time, not listed here, so the guard cannot drift from the nav.
 * Supervisor's landing is segment-dependent and is resolved at the call site.
 */
export const PINNED_LANDING = {
  kitchen: '/kitchen',
  captain: '/captain',
  cashier: '/tables',
  accountant: '/reports/pnl',
  supervisor: null,
};

/** Sub-pages that are reachable but never appear as a nav link of their own. */
export const EXTRA_ALLOWED_PATHS = {
  accountant: ['/reports/pnl', '/reports/gst', '/reports/shifts', '/reports/expenses'],
};

/** Which links a role may see before its ticks are consulted. */
function roleAllows(link, role) {
  return role === CUSTOM_ROLE
    ? link.roles.some((r) => r !== 'owner')   // owner-only routes are never inherited
    : link.roles.includes(role);
}

export function buildSidebarGroups(restaurant, role, permissions) {
  const strict = role === CUSTOM_ROLE;
  if (restaurant?.plan?.tier === 'marketing') {
    return MARKETING_NAV_GROUPS.map((group) => ({
      section: group.section,
      links: group.links
        .filter((l) => roleAllows(l, role))
        .filter((l) => canAccessNavPath(permissions, l.to, { strict })),
    })).filter((g) => g.links.length > 0);
  }
  const isCafe = restaurant?.segment === 'cafe';
  const isCloudKitchen = restaurant?.segment === 'cloud_kitchen';
  const isQsr = restaurant?.segment === 'qsr';
  const serviceMode = restaurant?.settings?.serviceModel?.mode;
  const spotMapOrdering = !!restaurant?.flags?.spotMapOrdering;
  const hasFastPos = !!restaurant && hasPlanFeature(restaurant, 'fastPos');
  // Super Flash POS (single-screen punch mode) only actually renders when
  // BOTH settings agree: `/qsr-pos` has to be on the new SpotMapPage route
  // (spotMapOrdering flag — SpotMapRouteGate.jsx) AND the store picked the
  // Super Flash punch screen for its takeaway/token counter
  // (settings.fastPos.punchScreen, only read by SpotMapPage when
  // fastOrderMode === 'takeaway'). The nav label should say so — otherwise
  // an owner who switched it on sees the exact same "Fast POS" label as
  // every other store and has no on-screen confirmation anything changed.
  const isSuperFlash = spotMapOrdering
    && restaurant?.settings?.fastOrderMode === 'takeaway'
    && restaurant?.settings?.fastPos?.punchScreen === 'super';

  return NAV_GROUPS.map((group) => {
    if (group.segment === 'qsr' && !isQsr) return null;
    const filteredLinks = group.links
      .filter((l) => roleAllows(l, role))
      // Per-member module ticks (#28). Hiding a link the server will 403 is the
      // whole point — a visible link that errors reads as a broken product.
      .filter((l) => canAccessNavPath(permissions, l.to, { strict }))
      .filter((l) => !l.feature || !restaurant || hasPlanFeature(restaurant, l.feature))
      // New-feature flag gate (house rule: ship dark, switch on per outlet).
      // Unlike the plan-feature filter above, this does NOT waive itself while
      // `restaurant` is still loading — a flagged-off feature flashing visible
      // for one frame before narrowing is exactly what "ships dark" rules out.
      // `flag` may name several per-outlet switches; all of them must be on.
      .filter((l) => !l.flag || [].concat(l.flag).every((f) => !!restaurant?.flags?.[f]))
      // The inverse: a link that is RETIRED by a flag rather than revealed by
      // one. Brain is folded into the notebook once Chotu is on (#214) — the
      // route still resolves and redirects, so no bookmark dies; it just stops
      // being a second entry in the sidebar competing with Chotu's.
      .filter((l) => !l.retiredByFlag || !restaurant?.flags?.[l.retiredByFlag])
      .filter((l) => !(isCafe && l.hideForCafe))
      .filter((l) => !(isCloudKitchen && l.hideForCloudKitchen))
      .filter((l) => !(isQsr && l.hideForQsr))
      .filter((l) => !(serviceMode === 'counter_token' && l.hideForCounterToken))
      .filter((l) => !(spotMapOrdering && l.hideForSpotMapOrdering))
      // An outlet on printed tickets has no board to link to. The mobile tab bar is
      // built from this same filtered list, so the supervisor's /kitchen tab goes too.
      .filter((l) => l.to !== '/kitchen' || kitchenDisplayEnabled(restaurant))
      .map((l) => {
        // Fast POS stands in for Take order on ANY segment that has the
        // feature, not just cafe. Otherwise `fastPos` is inert outside
        // cafe/qsr: this swap was cafe-only and the feature-gated link in the
        // QSR section is behind `segment: 'qsr'`, so a restro could be granted
        // Fast POS with no way to reach it. It REPLACES rather than joins Take
        // order — an outlet running the new POS should not be offered the old
        // screen beside it.
        const to = (isCafe || hasFastPos) && l.cafeTo ? l.cafeTo : l.to;
        const baseLabel = isQsr && l.qsrLabel ? l.qsrLabel
          : isCloudKitchen && l.cloudLabel && !hasFastPos ? l.cloudLabel
          : (isCafe || hasFastPos) && l.cafeLabel ? l.cafeLabel
          : l.label;
        // Override, regardless of segment: whichever nav entry actually lands
        // on /qsr-pos should say what it's about to show, once it's Super
        // Flash POS rather than the plain "Fast POS" every other store gets.
        const label = isSuperFlash && to === '/qsr-pos' ? 'Super Flash POS' : baseLabel;
        return { ...l, to, label };
      });

    if (filteredLinks.length === 0) return null;

    return {
      section: isQsr && group.qsrSection ? group.qsrSection : isCloudKitchen && group.cloudSection ? group.cloudSection : isCafe && group.cafeSection ? group.cafeSection : group.section,
      links: filteredLinks,
    };
  }).filter(Boolean);
}

/**
 * Every path that appears in the nav for SOME role.
 *
 * The access guard below only fires on these. Deep routes (/menu/items/:id,
 * report sub-pages) are deliberately left alone — guarding a path we cannot
 * evaluate would lock people out of pages they legitimately reach.
 */
export function allNavPaths() {
  const out = new Set();
  for (const group of [...NAV_GROUPS, ...MARKETING_NAV_GROUPS]) {
    for (const l of group.links) {
      out.add(l.to);
      if (l.cafeTo) out.add(l.cafeTo);
    }
  }
  return out;
}

/**
 * Where this role should land.
 *
 * Derived from the SAME nav config that decides what the role can see, so the
 * two can never disagree. Hardcoding a landing page is what broke supervisors
 * (#25): login sent every unmatched role to /dashboard, which supervisors have
 * no access to — the nav hid it and its data calls 403'd (all swallowed), so
 * they were met with an empty screen.
 */
export function landingPathFor(restaurant, role, permissions) {
  const groups = buildSidebarGroups(restaurant, role, permissions);
  // Skip `notLanding` links (task-7 review, Important 3) — a link can be
  // visible in the sidebar without being a candidate destination for the
  // auto-redirect. Without this, turning ON a per-outlet pilot flag for a
  // link that happens to land first in some role's otherwise-empty group
  // (the Ops tab for an accountant) silently relocates that role's home
  // screen the moment the flag flips, which is exactly what "ships dark"
  // is supposed to rule out.
  for (const g of groups) {
    const landing = g.links.find((l) => !l.notLanding);
    if (landing) return landing.to;
  }
  // Every visible link, in every group, happens to be `notLanding` — land on
  // the very first one anyway. A role stranded with no route at all is worse
  // than one landing somewhere marked "not ideal for landing."
  return groups?.[0]?.links?.[0]?.to || null;
}

/** Can this role reach this exact nav path? Unknown paths are always allowed. */
export function canSeePath(restaurant, role, pathname, permissions) {
  if (!allNavPaths().has(pathname)) return true;
  const groups = buildSidebarGroups(restaurant, role, permissions);
  return groups.some((g) => g.links.some((l) => l.to === pathname));
}


/**
 * Per-role mobile bottom-tab ordering. Each entry is a route, or an array of
 * fallback candidates (first one PRESENT in the gated sidebar wins — used for the
 * segment-dependent "Fast POS" tab: /qsr-pos on cafe, else /take-order).
 * Routes are resolved against buildSidebarGroups() output, so plan/role/segment
 * gating and segment labels are inherited — this list only decides ORDER, never
 * visibility. Roles absent here (kitchen, captain) get no bottom bar by design.
 * (Cashier has no /orders access — it is deliberately not listed.)
 */
const MOBILE_PRIMARY = {
  owner:      ['/dashboard', '/orders', ['/qsr-pos', '/take-order'], '/cash-register'],
  manager:    ['/dashboard', '/orders', ['/qsr-pos', '/take-order'], '/cash-register'],
  supervisor: [['/qsr-pos', '/take-order'], '/orders', '/kitchen', '/table-map'],
  cashier:    [['/qsr-pos', '/take-order'], '/table-map', '/tables', '/cash-register'],
  accountant: ['/reports', '/expenses'],
};

/** Short labels for tabs whose sidebar label is too long for a bottom-bar cell. */
const MOBILE_TAB_LABEL = {
  '/dashboard': 'Home',
  '/cash-register': 'Cash',
  '/expenses': 'Expenses',
};

/**
 * Resolve up to 4 role-primary bottom-tab destinations from the gated sidebar.
 * Returns [] for kitchen/captain/unknown roles (no bottom bar). Consumed by AppLayout.
 */
export function buildBottomTabs(restaurant, role, permissions) {
  const primary = MOBILE_PRIMARY[role];
  if (!primary) return [];
  // Built from the already-filtered sidebar, so the mobile tabs inherit the
  // member's module ticks (#28) for free.
  const groups = buildSidebarGroups(restaurant, role, permissions);
  const byRoute = new Map();
  for (const g of groups) for (const l of g.links) byRoute.set(l.to, l);
  const tabs = [];
  for (const entry of primary) {
    const candidates = Array.isArray(entry) ? entry : [entry];
    const found = candidates.map((r) => byRoute.get(r)).find(Boolean);
    if (found) tabs.push({ to: found.to, label: MOBILE_TAB_LABEL[found.to] || found.label });
    if (tabs.length === 4) break;
  }
  return tabs;
}

export default function OwnerLayout() {
  useWakeLock(); // keep the screen awake across the whole dashboard
  const location = useLocation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const [restaurant, setRestaurant] = useState(null);
  const [askOpen, setAskOpen] = useState(false);
  const [askInitialQuestion, setAskInitialQuestion] = useState('');
  // Single useNotifications instance — feeds both NotificationBell and NotificationTicker.
  // Called unconditionally (rules of hooks); effects guard on restaurantId internally.
  const [bellOpen, setBellOpen] = useState(false);
  const notifHook = useNotifications(restaurant?._id);
  const refetchRestaurant = useCallback(() => {
    axios.get('/restaurants/me').then(({ data }) => setRestaurant(data)).catch(() => {});
  }, []);

  const handleAskFromSpotlight = useCallback((question) => {
    setAskInitialQuestion(question);
    setAskOpen(true);
  }, []);

  const closeAskPanel = useCallback(() => {
    setAskOpen(false);
    setAskInitialQuestion('');
  }, []);
  useEffect(() => {
    refetchRestaurant();
  }, [refetchRestaurant, location.pathname]);

  const role = user?.role || 'owner';
  const modulePerms = user?.permissions;

  // #25: a role that lands on a page it cannot see gets a blank screen — the nav
  // hides it and every fetch 403s into a swallowed .catch(). Bounce to the first
  // page this role can actually use. Only nav paths are guarded, so deep links
  // and sub-routes are untouched.
  useEffect(() => {
    if (!restaurant || !role) return;
    if (canSeePath(restaurant, role, location.pathname, modulePerms)) return;
    const landing = landingPathFor(restaurant, role, modulePerms);
    if (landing && landing !== location.pathname) navigate(landing, { replace: true });
  }, [restaurant, role, modulePerms, location.pathname, navigate]);

  const sidebarGroups = buildSidebarGroups(restaurant, role, modulePerms);
  const bottomTabs = buildBottomTabs(restaurant, role, modulePerms);

  // Navigation shortcuts (g + letter), per-user customizable. Decorate each nav link with the
  // letter it "owns" (conflict-resolved) so the sidebar can show a hint, and drive the chords.
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shortcutsVer, setShortcutsVer] = useState(0);
  const navRoutes = useMemo(() => sidebarGroups.flatMap((g) => g.links.map((l) => l.to)), [sidebarGroups]);
  const routeToLetter = useMemo(() => {
    const map = buildKeyMap(navRoutes, loadCustom(user?.id));
    const inv = {};
    for (const [letter, route] of Object.entries(map)) inv[route] = letter;
    return inv;
  }, [navRoutes, user?.id, shortcutsVer]);
  const decoratedGroups = useMemo(
    () => sidebarGroups.map((g) => ({ ...g, links: g.links.map((l) => ({ ...l, shortcut: routeToLetter[l.to] })) })),
    [sidebarGroups, routeToLetter]
  );
  useGoToShortcuts({ routes: navRoutes, userId: user?.id, onHelp: () => setShortcutsOpen(true), enabled: !shortcutsOpen });

  // Role-based landing redirects. IMPORTANT: these conditional `return`s MUST stay
  // below EVERY hook above. The supervisor guard depends on `restaurant`, which loads
  // async, so it is false on the first render (restaurant null) and true on the next
  // (restaurant loaded). If any hook ran after these returns, that flip would change
  // the hook count between renders and crash with React #300 ("rendered fewer hooks").
  //
  // These allow-lists used to be written out by hand here, and they drifted from
  // the nav that decides what each role is actually OFFERED. A cashier is given
  // Cash Register and Redeem rewards in the sidebar, but this guard permitted
  // only /tables, /table-map and /expenses — so both links bounced instantly
  // back to /tables and read as dead buttons. Supervisors had the same dead
  // Redeem link. Deriving the allow-list from `sidebarGroups` means the two can
  // no longer disagree, whatever gets added to the nav later.
  // Everywhere this role can actually land: its sidebar links, its hidden
  // sub-pages, and its OWN pinned page even when the nav hides that page.
  //
  // The last part is why this exists. A captain's only link is Room service,
  // which is hidden at a cafe or cloud kitchen and gated on the roomService
  // plan feature — so the sidebar comes back empty, the redirect below
  // correctly leaves them on /captain, and the "No areas enabled" panel then
  // rendered straight over the top of the queue that is the entire point of the
  // role. The two guards were each asking a different question. Now they share
  // one answer.
  // A supervisor lands on whichever POS the sidebar actually offers. Reading it
  // back off the nav rather than recomputing the segment rule is the same
  // lesson as the comment above: the old `cafe||qsr ? /qsr-pos : /take-order`
  // went stale the moment Fast POS became reachable on other segments, and
  // pinned supervisors to a screen their own sidebar no longer had.
  const navPaths = sidebarGroups.flatMap((g) => g.links.map((l) => l.to));
  const posLanding = navPaths.find((to) => to === '/qsr-pos' || to === '/take-order');
  const pinnedLanding = role === 'supervisor' ? (posLanding ?? '/take-order') : PINNED_LANDING[role];
  const reachablePaths = new Set([
    ...sidebarGroups.flatMap((g) => g.links.map((l) => l.to)),
    ...(EXTRA_ALLOWED_PATHS[role] || []),
    ...(pinnedLanding ? [pinnedLanding] : []),
  ]);

  if (restaurant && role in PINNED_LANDING) {
    const allowed = new Set([
      ...sidebarGroups.flatMap((g) => g.links.map((l) => l.to)),
      ...(EXTRA_ALLOWED_PATHS[role] || []),
    ]);
    if (!allowed.has(location.pathname)) {
      // Same derivation as pinnedLanding above — off the nav, not the segment.
      const pinned = role === 'supervisor' ? (posLanding ?? '/take-order') : PINNED_LANDING[role];
      // Sidebar first; then this role's own page even when the nav hides it —
      // a captain at a cafe outlet has room service hidden by segment, but that
      // queue is still the entire point of the role, so it beats a dead end.
      const target = allowed.has(pinned)
        ? pinned
        : (landingPathFor(restaurant, role, modulePerms) || pinned);
      if (target && target !== location.pathname) return <Navigate to={target} replace />;
    }
  }

  const planLabel = role === 'owner' && restaurant
    ? `${getSegmentPlanName(restaurant)}${restaurant.plan?.billingInterval === 'yearly' ? ' (yearly)' : ''}`
    : null;
  const userEmail = role === 'owner' ? restaurant?.owner?.email : user?.email;
  const brandName = restaurant?.name || 'RestroBomb';

  const periodEnd = restaurant?.plan?.currentPeriodEndsAt;
  const isExpired = periodEnd && new Date(periodEnd) <= new Date();

  // Notification bell: shown for owner/manager/cashier. When the Ask bar is
  // present (owner/manager + brainAsk), the bell rides on its right; otherwise
  // it falls back to the sidebar header so cashiers/non-brainAsk keep it.
  const showBell = !!restaurant && ['owner', 'manager', 'cashier'].includes(role);
  const askBarShown =
    !!restaurant && (role === 'owner' || role === 'manager') && hasPlanFeature(restaurant, 'brainAsk');
  const bellEl = showBell ? (
    <NotificationBell
      restaurantId={restaurant._id}
      items={notifHook.items}
      unreadCount={notifHook.unreadCount}
      settings={notifHook.settings}
      markRead={notifHook.markRead}
      markAllRead={notifHook.markAllRead}
      muted={notifHook.muted}
      setMuted={notifHook.setMuted}
      open={bellOpen}
      onOpenChange={setBellOpen}
      spotMapOrdering={!!restaurant?.flags?.spotMapOrdering}
    />
  ) : null;

  // Sling voice ear, reachable from any owner page (rides beside the bell). Route-gated
  // off Fast POS, where the POS surface owns the mic — one shared on/off flag.
  const voiceMicEl = restaurant ? (
    <GlobalVoiceMic restaurant={restaurant} onQuestion={handleAskFromSpotlight} canAsk={askBarShown} />
  ) : null;
  // flex-wrap so the same element fits both homes: a roomy top bar, and the
  // 4rem collapsed sidebar rail, where mic + bell would otherwise overflow.
  const headerRightEl = (voiceMicEl || bellEl) ? (
    <div className="flex flex-wrap items-center justify-center gap-2">{voiceMicEl}{bellEl}</div>
  ) : null;

  // Mobile top-app-bar actions: an Ask entry (when the Ask bar is available) + the bell.
  // The desktop AskSpotlight is hidden on mobile (see topBar below); this button replaces it.
  // The mic deliberately stays out of here: the topBar is CSS-hidden on mobile but still
  // mounted, so a second GlobalVoiceMic would put two wake-word listeners on one page.
  const mobileActions = (
    <>
      {askBarShown && (
        <button
          type="button"
          onClick={() => setAskOpen(true)}
          aria-label="Ask your restaurant"
          className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100"
        >
          {/* Clean chat bubble (rounded speech bubble + two text lines) */}
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
            <path d="M8.5 9.5h7M8.5 13h4.5" />
          </svg>
        </button>
      )}
      {bellEl}
    </>
  );

  return (
    <ProtectedOwner>
      <BillRequestAlert
        restaurantId={restaurant?._id}
        userRole={role}
      />
      {/* Nothing this member can open. Reachable when a role preset grants only
          areas the plan has switched off, and previously it rendered as a blank
          app with no nav and no explanation — the bounce in the effect above
          has nowhere to send them. Say what happened instead. */}
      {restaurant && !isExpired && reachablePaths.size === 0 ? (
        <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-4">
          <div className="max-w-md rounded-xl border border-gray-200 bg-white p-6 text-center">
            <h2 className="text-xl font-semibold text-gray-900">No areas enabled</h2>
            <p className="mt-2 text-gray-600">
              Your account does not have access to any part of the dashboard yet. Ask the owner to
              enable an area for you from the Team page.
            </p>
          </div>
        </div>
      ) : restaurant && isExpired ? (
        <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-4">
          <div className="max-w-md rounded-xl border border-red-200 bg-red-50 p-6 text-center">
            <h2 className="text-xl font-semibold text-red-900">Plan expired</h2>
            <p className="mt-2 text-red-800">
              Your subscription has ended. Please renew to continue using the dashboard.
            </p>
            <a
              href="mailto:support@restrobomb.com"
              className="mt-4 inline-block rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
            >
              Contact us to renew
            </a>
          </div>
        </div>
      ) : (
        <RestaurantProvider restaurant={restaurant} refetchRestaurant={refetchRestaurant}>
          {restaurant && <PlanExpiryBanner restaurant={restaurant} />}
          {restaurant && <PrinterModeMigrationBanner restaurant={restaurant} />}
          {askBarShown && (
            <AskPanel
              restaurantId={restaurant._id}
              isOpen={askOpen}
              onClose={closeAskPanel}
              initialQuestion={askInitialQuestion}
            />
          )}
          <PushNotificationPrompt />
          {restaurant && <SlingBubble restaurantId={restaurant._id} />}
          {voiceAgentOn(restaurant) && serverDraftOn(restaurant) && <VoiceDraftCard restaurantId={restaurant._id} />}
          <CashDrawerReminderModal restaurant={restaurant} userRole={role} />
          {/* Raised by the axios interceptor whenever a stock mutation returns 423. */}
          <InventoryUnlockPrompt />
          <ShortcutsPanel
            open={shortcutsOpen}
            onClose={() => setShortcutsOpen(false)}
            groups={sidebarGroups}
            userId={user?.id}
            onChange={() => setShortcutsVer((v) => v + 1)}
          />
          <AppLayout
            sidebarGroups={decoratedGroups}
            bottomTabs={bottomTabs}
            mobileActions={mobileActions}
            brandName={brandName}
            userEmail={userEmail}
            planLabel={planLabel}
            agentStatusPill={<AgentStatusPill printerType={restaurant?.settings?.printerType} />}
            headerRight={askBarShown ? null : headerRightEl}
            groupBar={<GroupBanner />}
            // Failed-print banner, only for stores with flags.printFailureAlerts.
            // Deliberately on every OwnerLayout page INCLUDING /kitchen: the
            // kitchen is who misses the tickets when the KOT printer stops
            // (list-only for the kitchen role; paired TVs use KdsDeviceLayout).
            alertBar={restaurant?.flags?.printFailureAlerts ? <PrintFailureBanner /> : null}
            topBar={askBarShown ? <div className="hidden md:block"><AskSpotlight onAsk={handleAskFromSpotlight} rightSlot={headerRightEl} /></div> : null}
            ticker={
              restaurant && ['owner', 'manager', 'cashier'].includes(role) && (
                <NotificationTicker
                  items={notifHook.items}
                  onOpen={() => setBellOpen(true)}
                />
              )
            }
          />
        </RestaurantProvider>
      )}
      {/* Self-gates on role (owner/manager) and path; deliberately outside the plan-expiry branch. */}
      <SupportChatWidget />
    </ProtectedOwner>
  );
}
