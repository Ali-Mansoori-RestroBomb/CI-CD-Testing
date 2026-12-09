import { useState, useCallback, Suspense } from 'react';
import BrandLogo from './BrandLogo.jsx';
import { PageLoader } from './BrandLoader.jsx';
import { Outlet, useNavigate, NavLink } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore.js';
import { useUiStore } from '../../store/uiStore.js';
import OfflineBanner from '../owner/OfflineBanner.jsx';
import Button from './Button.jsx';
import MobileAppBar from '../mobile/MobileAppBar.jsx';
import MobileBottomNav from '../mobile/MobileBottomNav.jsx';
import MoreSheet from '../mobile/MoreSheet.jsx';
import {
  IconDashboard,
  IconOrders,
  IconMenu,
  IconTable,
  IconRiders,
  IconReviews,
  IconComplaints,
  IconSetup,
  IconKitchen,
  IconLogout,
  IconChart,
  IconTeam,
  IconUpsell,
  IconNotifications,
  IconCreditCard,
  IconClock,
  IconDocument,
  IconTag,
  IconRoomService,
  IconRoom,
  IconClipboardList,
  IconDailyRegister,
  IconBolt,
  IconRoute,
  IconLayers,
  IconShoppingBag,
  IconPrepToday,
  IconMenuDoctor,
  IconSupport,
  IconLaunchpad,
  IconBrain,
  IconReports,
  IconCashRegister,
  IconExpenses,
  IconCustomers,
  IconAggregator,
  IconConnect,
  IconHome,
  IconGift,
  IconQr,
  IconAttendance,
  IconIdBadge,
  IconAdjustments,
  IconPayroll,
  IconWaitlist,
} from '../icons/index.jsx';

export const ICON_MAP = {
  '/dashboard': IconDashboard,
  '/analytics': IconChart,
  '/menu': IconMenu,
  '/menu/upsell': IconUpsell,
  '/menu/intelligence': IconChart,
  '/menu/service-slots': IconClock,
  '/upsell-settings': IconUpsell,
  '/offers': IconTag,
  '/marketing': IconNotifications,
  '/payments': IconCreditCard,
  '/orders': IconOrders,
  '/waitlist': IconWaitlist,
  '/take-order': IconOrders,
  '/tables': IconTable,
  '/table-map': IconTable,
  '/riders': IconRiders,
  '/reviews': IconReviews,
  '/complaints': IconComplaints,
  '/onboarding': IconSetup,
  '/kitchen': IconKitchen,
  '/captain': IconRoomService,
  '/rooms': IconRoom,
  '/room-orders': IconClipboardList,
  '/staff': IconTeam,
  '/hr/attendance': IconAttendance,
  '/hr/people': IconIdBadge,
  '/hr/adjustments': IconAdjustments,
  '/hr/requests': IconClipboardList,
  '/bills': IconClipboardList,
  '/hr/payroll': IconPayroll,
  '/inventory': IconClipboardList,
  '/daily-stock': IconDailyRegister,
  '/shift-reports': IconChart,
  '/cash-register': IconCashRegister,
  '/settings': IconSetup,
  '/qsr-pos': IconBolt,
  '/ordering-flow': IconRoute,
  '/combo-templates': IconLayers,
  '/prep-today': IconPrepToday,
  '/ops': IconClipboardList,
  '/brain': IconBrain,
  '/menu-doctor': IconMenuDoctor,
  '/support': IconSupport,
  '/launchpad': IconLaunchpad,
  '/reports': IconReports,
  '/expenses': IconExpenses,
  '/customers': IconCustomers,
  '/marketing-kit': IconHome,
  '/marketing-kit/reviews': IconReviews,
  '/marketing-kit/redeem': IconGift,
  '/marketing-kit/campaigns': IconNotifications,
  '/marketing-kit/content': function IconDocSmall() { return <IconDocument className="h-5 w-5" />; },
  '/marketing-kit/settings': IconSetup,
  '/superadmin/marketing-kits/new': IconQr,
  '/aggregator': IconAggregator,
  '/connect/import': IconConnect,
  // Superadmin
  '/superadmin': IconDashboard,
  '/superadmin/restaurants': IconShoppingBag,
  '/superadmin/support': IconComplaints,
  '/superadmin/alerts': IconNotifications,
  '/superadmin/payments': IconCreditCard,
  '/superadmin/pipeline': IconRoute,
  '/superadmin/restaurants/new': IconSetup,
  '/superadmin/revenue': IconChart,
  '/superadmin/admins': IconTeam,
};

const SIDEBAR_COLLAPSE_KEY = 'tableos-sidebar-collapsed';
const SIDEBAR_SECTIONS_KEY = 'tableos-sidebar-sections';

function loadCollapseState() {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === 'true';
  } catch {
    return false;
  }
}

function loadSectionState(groups) {
  try {
    const stored = JSON.parse(localStorage.getItem(SIDEBAR_SECTIONS_KEY) || '{}');
    const state = {};
    (groups || []).forEach((g) => {
      state[g.section] = g.section in stored ? stored[g.section] : true;
    });
    return state;
  } catch {
    const state = {};
    (groups || []).forEach((g) => { state[g.section] = true; });
    return state;
  }
}

/**
 * Renders a single nav link.
 *
 * collapsed=false (default): icon + label text side by side.
 * collapsed=true: icon only. The <NavLink> gets aria-label=label so keyboard
 * users and screen readers still see the destination name. A <title> element
 * inside the SVG is NOT used here — instead the link's accessible name covers
 * both the tooltip contract and screen-reader contract.
 *
 * CSS tooltip via `title` attribute on the <NavLink> gives the browser native
 * hover tooltip (free, no JS). For richer tooltip support in the future the
 * component can be upgraded; this satisfies the spec requirement.
 */
function renderNavLink(link, onClose, collapsed) {
  const Icon = link.icon || ICON_MAP[link.to];
  if (collapsed) {
    return (
      <NavLink
        key={link.to}
        to={link.to}
        onClick={onClose}
        aria-label={link.label}
        title={link.label}
        className={({ isActive }) =>
          `flex items-center justify-center rounded-lg py-2.5 transition duration-200 ${
            isActive
              ? 'border-l-4 border-primary-500 bg-primary-50 text-primary-700'
              : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
          }`
        }
      >
        {Icon && <Icon />}
      </NavLink>
    );
  }
  return (
    <NavLink
      key={link.to}
      to={link.to}
      onClick={onClose}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-lg py-2 pr-3 text-sm font-medium transition duration-200 ${
          isActive
            ? 'border-l-4 border-primary-500 bg-primary-50 pl-2 text-primary-700'
            : 'pl-3 text-gray-600 hover:bg-gray-100 hover:text-gray-900'
        }`
      }
    >
      {Icon && <Icon />}
      <span>{link.label}</span>
      {link.shortcut && (
        <kbd className="ml-auto hidden rounded border border-gray-200 bg-gray-50 px-1 text-[10px] font-semibold leading-4 text-gray-400 lg:inline-block">
          G{link.shortcut.toUpperCase()}
        </kbd>
      )}
    </NavLink>
  );
}

/** Inline SVG: double chevron pointing left (collapse) */
function IconCollapseLeft() {
  return (
    <svg
      className="h-4 w-4"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7M18 19l-7-7 7-7" />
    </svg>
  );
}

/** Inline SVG: double chevron pointing right (expand) */
function IconExpandRight() {
  return (
    <svg
      className="h-4 w-4"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M13 5l7 7-7 7M6 5l7 7-7 7" />
    </svg>
  );
}

export default function AppLayout({ sidebarGroups, sidebarLinks, brandName = 'RestroBomb', userEmail, planLabel, agentStatusPill, headerRight, ticker, topBar, groupBar, alertBar = null, bottomTabs = [], mobileActions = null }) {
  const logout = useAuthStore((s) => s.logout);
  const bottomNavHidden = useUiStore((s) => s.bottomNavHidden);
  const navigate = useNavigate();
  const [moreOpen, setMoreOpen] = useState(false);
  const [openSections, setOpenSections] = useState(() => loadSectionState(sidebarGroups));
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => loadCollapseState());

  const toggleSection = useCallback((sectionName) => {
    setOpenSections((prev) => {
      const next = { ...prev, [sectionName]: !prev[sectionName] };
      try {
        localStorage.setItem(SIDEBAR_SECTIONS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const toggleCollapse = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSE_KEY, String(next));
      } catch {}
      return next;
    });
  }, []);

  const handleLogout = () => {
    const isSuperadmin = (sidebarGroups || sidebarLinks || [])
      .some?.((g) => (g.links || [g]).some?.((l) => l.to?.startsWith('/superadmin')));
    logout();
    navigate(isSuperadmin ? '/superadmin/login' : '/login', { replace: true });
  };

  const onClose = () => setMoreOpen(false);

  /**
   * Desktop sidebar chrome:
   *
   * Expanded (sidebarCollapsed=false):
   *   - w-64
   *   - brand name visible
   *   - section headers with text + chevron
   *   - nav links: icon + label
   *   - toggle button: "Collapse sidebar" with left-arrow icon
   *
   * Collapsed (sidebarCollapsed=true):
   *   - w-16
   *   - brand initial (or just icon)
   *   - section headers hidden (only icons visible)
   *   - nav links: icon only, aria-label + title = label
   *   - toggle button: "Expand sidebar" with right-arrow icon
   */

  /**
   * buildDesktopSidebarContent: produces the <> fragment that goes inside the
   * desktop aside. We build it as a function so we can also keep the mobile
   * drawer always using the un-collapsed (full) layout.
   */
  function buildDesktopNav() {
    if (sidebarGroups) {
      return sidebarGroups.map((group, gi) => {
        const isOpen = openSections[group.section] !== false;
        if (sidebarCollapsed) {
          // In rail mode: show ALL section icons regardless of accordion open state.
          // The section heading is hidden in rail mode, so accordion-collapsed sections
          // would become completely unreachable if we gated icons on isOpen.
          return (
            <div key={group.section} className={gi > 0 ? 'mt-2' : ''}>
              <div className="flex flex-col items-center gap-0.5">
                {group.links.map((link) => renderNavLink(link, onClose, true))}
              </div>
            </div>
          );
        }
        return (
          <div key={group.section} className={gi > 0 ? 'mt-4' : ''}>
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => toggleSection(group.section)}
              className="group mb-1 flex w-full items-center justify-between rounded px-3 py-1 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-1 hover:bg-gray-50"
            >
              <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 group-hover:text-gray-500">
                {group.section}
              </span>
              <svg
                className={`h-3.5 w-3.5 flex-shrink-0 text-gray-300 transition-transform duration-150 ease-out motion-reduce:transition-none group-hover:text-gray-400 ${isOpen ? '' : '-rotate-90'}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2.5}
                aria-hidden="true"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {isOpen && (
              <div className="space-y-0.5">
                {group.links.map((link) => renderNavLink(link, onClose, false))}
              </div>
            )}
          </div>
        );
      });
    }
    if (sidebarLinks) {
      if (sidebarCollapsed) {
        return (
          <div className="flex flex-col items-center gap-0.5">
            {sidebarLinks.map((link) => link.to ? renderNavLink(link, onClose, true) : null)}
          </div>
        );
      }
      return (
        <div className="space-y-0.5">
          {sidebarLinks.map((link) => link.to ? renderNavLink(link, onClose, false) : null)}
        </div>
      );
    }
    return null;
  }

  /** Mobile drawer always uses the full (non-collapsed) layout */
  const mobileSidebarContent = (
    <>
      <div className="flex h-16 items-center gap-2 border-b border-gray-100 px-4">
        <BrandLogo size={26} className="shrink-0" />
        <span className="flex-1 text-lg font-bold text-gray-900 truncate">{brandName}</span>
        {headerRight && <div className="ml-2 shrink-0">{headerRight}</div>}
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-2">
        {sidebarGroups ? (
          sidebarGroups.map((group, gi) => {
            const isOpen = openSections[group.section] !== false;
            return (
              <div key={group.section} className={gi > 0 ? 'mt-4' : ''}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleSection(group.section)}
                  className="group mb-1 flex w-full items-center justify-between rounded px-3 py-1 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-1 hover:bg-gray-50"
                >
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 group-hover:text-gray-500">
                    {group.section}
                  </span>
                  <svg
                    className={`h-3.5 w-3.5 flex-shrink-0 text-gray-300 transition-transform duration-150 ease-out motion-reduce:transition-none group-hover:text-gray-400 ${isOpen ? '' : '-rotate-90'}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2.5}
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                {isOpen && (
                  <div className="space-y-0.5">
                    {group.links.map((link) => renderNavLink(link, onClose, false))}
                  </div>
                )}
              </div>
            );
          })
        ) : sidebarLinks ? (
          <div className="space-y-0.5">
            {sidebarLinks.map((link) => link.to ? renderNavLink(link, onClose, false) : null)}
          </div>
        ) : null}
      </nav>
      <div className="border-t border-gray-100 p-3">
        {agentStatusPill && (
          <div className="mb-3 px-3 py-2">
            {agentStatusPill}
          </div>
        )}
        {(userEmail || planLabel) && (
          <div className="mb-2 px-3 py-2 text-xs text-gray-500">
            {planLabel && <span className="block font-medium text-gray-600">{planLabel}</span>}
            {userEmail && <span className="block truncate">{userEmail}</span>}
          </div>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-full justify-start gap-2"
          onClick={handleLogout}
        >
          <IconLogout />
          Log out
        </Button>
      </div>
    </>
  );

  /** Desktop sidebar: full vs rail */
  const desktopSidebarContent = (
    <>
      {/* Header row: brand + notification bell + collapse toggle */}
      <div className={`flex h-16 items-center border-b border-gray-100 ${sidebarCollapsed ? 'flex-col justify-center gap-1 px-2 py-2' : 'gap-2 px-4'}`}>
        <BrandLogo size={sidebarCollapsed ? 30 : 26} className="shrink-0" />
        {!sidebarCollapsed && (
          <span className="flex-1 text-lg font-bold text-gray-900 truncate">{brandName}</span>
        )}
        {!sidebarCollapsed && headerRight && (
          <div className="mr-2 shrink-0">{headerRight}</div>
        )}
        <button
          type="button"
          onClick={toggleCollapse}
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className={`flex items-center justify-center rounded-md p-1.5 text-gray-400 transition duration-150 hover:bg-gray-100 hover:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-1 ${sidebarCollapsed ? 'mt-1' : ''}`}
        >
          {sidebarCollapsed ? <IconExpandRight /> : <IconCollapseLeft />}
        </button>
      </div>

      {/* #102: the collapsed rail's header row has no room beside the logo and
          the expand button, and simply dropping headerRight left the stores
          without an Ask bar — and EVERY cashier, whose bell lives here too —
          with no way to reach notifications at all once they collapsed the
          sidebar. Give it its own row instead of stretching the header. */}
      {sidebarCollapsed && headerRight && (
        <div className="flex justify-center border-b border-gray-100 py-2">{headerRight}</div>
      )}

      {/* Nav */}
      <nav className={`flex-1 overflow-y-auto py-2 ${sidebarCollapsed ? 'px-1' : 'px-3'}`}>
        {buildDesktopNav()}
      </nav>

      {/* Footer */}
      <div className="border-t border-gray-100 p-3">
        {!sidebarCollapsed && agentStatusPill && (
          <div className="mb-3 px-3 py-2">
            {agentStatusPill}
          </div>
        )}
        {!sidebarCollapsed && (userEmail || planLabel) && (
          <div className="mb-2 px-3 py-2 text-xs text-gray-500">
            {planLabel && <span className="block font-medium text-gray-600">{planLabel}</span>}
            {userEmail && <span className="block truncate">{userEmail}</span>}
          </div>
        )}
        {sidebarCollapsed ? (
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Log out"
            title="Log out"
            className="flex w-full items-center justify-center rounded-lg p-2 text-gray-500 transition duration-150 hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-1"
          >
            <IconLogout />
          </button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2"
            onClick={handleLogout}
          >
            <IconLogout />
            Log out
          </Button>
        )}
      </div>
    </>
  );

  return (
    // One screen-high column: the banners (offline, operational alerts) and the
    // shell share it, and the shell takes the rest (flex-1). With the shell as its
    // own min-h-screen below the banners, every page was a screen PLUS the
    // banner, so the document always scrolled by the banner's height.
    <div className="flex min-h-screen flex-col">
      <OfflineBanner />
      {/* Operational alerts (a printer that stopped printing). Rendered OUTSIDE
          <main> on purpose: the page scrolls the document, and main has
          overflow-auto without a fixed height, so a sticky child of main would
          stick to main — which never scrolls — and leave with the page. Here it
          sticks to the document: under the fixed mobile app bar (top-14) on
          phones, at the top on desktop, offset past the fixed sidebar (which
          stacks above it, z-30). */}
      {alertBar && (
        <div
          className="sticky top-14 z-20 md:top-0 md:pl-[var(--rb-content-left)] transition-[padding] duration-200 ease-in-out motion-reduce:transition-none"
          style={{ '--rb-content-left': sidebarCollapsed ? '4rem' : '16rem' }}
        >
          {alertBar}
        </div>
      )}
      <div
      className="flex flex-1 bg-surface-50"
      style={{ '--rb-content-left': sidebarCollapsed ? '4rem' : '16rem' }}
    >
      {/* Desktop sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-gray-200 bg-white shadow-card transition-[width] duration-200 ease-in-out motion-reduce:transition-none md:flex ${
          sidebarCollapsed ? 'w-16' : 'w-64'
        }`}
      >
        {desktopSidebarContent}
      </aside>

      {/* Mobile navigation now lives in the bottom bar + this "More" sheet
          (reusing the same grouped nav content). */}
      <MoreSheet open={moreOpen} onClose={() => setMoreOpen(false)}>
        {mobileSidebarContent}
      </MoreSheet>

      {/* Main content */}
      <main className={`flex-1 overflow-auto transition-[padding] duration-200 ease-in-out motion-reduce:transition-none ${sidebarCollapsed ? 'md:pl-16' : 'md:pl-64'}`}>
        {/* Mobile top app bar (md:hidden) — brand + page title + actions. Replaces the
            old in-content "Menu" button; navigation is the bottom bar + More sheet. */}
        {/* onMenu only for roles with no bottom bar (captain, kitchen). The More
            sheet is otherwise reachable solely from that bar, and Log out lives
            inside it — so those roles could not sign out at all. Roles that do
            have the bar keep a single entry point, not two. */}
        <MobileAppBar
          brandName={brandName}
          sidebarGroups={sidebarGroups}
          sidebarLinks={sidebarLinks}
          actions={mobileActions}
          onMenu={bottomTabs?.length ? undefined : () => setMoreOpen(true)}
        />
        {/* Spacer occupies the fixed MobileAppBar's height (h-14) so content still starts
            below it. Mobile-only — the bar is md:hidden and fixed, so it's out of flow. */}
        <div className="h-14 md:hidden" aria-hidden="true" />
        {/* Group "acting as branch" bar — sits inside the offset main so it never slides under the sidebar */}
        {groupBar}
        {/* Top bar (Ask bar) — sticky inside the offset main so it never slides under the sidebar */}
        {topBar}
        {/* Urgent notification strip — rendered above page content */}
        {ticker}
        {/* px-4 mobile gutter; pb-24 clears the fixed bottom bar; desktop keeps p-8. */}
        <div className="px-4 py-4 pb-24 md:p-8 md:pb-8">
          {/* Content-area Suspense: lazy page chunks load here so the sidebar + header
              stay mounted (no full-shell blank / "reload" on tab clicks). */}
          <Suspense fallback={<PageLoader />}>
            <Outlet />
          </Suspense>
        </div>
      </main>
      {/* Fixed bottom tab bar (md:hidden) — renders nothing when bottomTabs is empty
          or when a full-screen operating flow (Fast POS cart/settle) owns the bottom. */}
      {!bottomNavHidden && <MobileBottomNav tabs={bottomTabs} onMore={() => setMoreOpen(true)} />}
      </div>
    </div>
  );
}
