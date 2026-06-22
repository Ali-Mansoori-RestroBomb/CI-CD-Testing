import { useState, useCallback } from 'react';
import { Outlet, useNavigate, NavLink } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore.js';
import Button from './Button.jsx';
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
  IconTag,
  IconRoomService,
  IconRoom,
  IconClipboardList,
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
  IconExpenses,
  IconCustomers,
  IconAggregator,
  IconConnect,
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
  '/take-order': IconOrders,
  '/tables': IconTable,
  '/table-map': IconTable,
  '/riders': IconRiders,
  '/reviews': IconReviews,
  '/complaints': IconComplaints,
  '/onboarding': IconSetup,
  '/kitchen': IconKitchen,
  '/kitchen/settings': IconSetup,
  '/captain': IconRoomService,
  '/rooms': IconRoom,
  '/room-orders': IconClipboardList,
  '/staff': IconTeam,
  '/inventory': IconClipboardList,
  '/shift-reports': IconChart,
  '/settings': IconSetup,
  '/qsr-pos': IconBolt,
  '/ordering-flow': IconRoute,
  '/combo-templates': IconLayers,
  '/prep-today': IconPrepToday,
  '/brain': IconBrain,
  '/menu-doctor': IconMenuDoctor,
  '/support': IconSupport,
  '/launchpad': IconLaunchpad,
  '/reports': IconReports,
  '/expenses': IconExpenses,
  '/customers': IconCustomers,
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

function renderNavLink(link, onClose) {
  const Icon = ICON_MAP[link.to];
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
    </NavLink>
  );
}

const SIDEBAR_SECTIONS_KEY = 'tableos-sidebar-sections';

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

export default function AppLayout({ sidebarGroups, sidebarLinks, brandName = 'RestroBomb', userEmail, planLabel, agentStatusPill }) {
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [openSections, setOpenSections] = useState(() => loadSectionState(sidebarGroups));

  const toggleSection = useCallback((sectionName) => {
    setOpenSections((prev) => {
      const next = { ...prev, [sectionName]: !prev[sectionName] };
      try {
        localStorage.setItem(SIDEBAR_SECTIONS_KEY, JSON.stringify(next));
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

  const onClose = () => setSidebarOpen(false);

  // sidebarContent is a JSX value (not a component) so React never unmounts it
  // on re-render — toggling openSections updates in-place without DOM replacement.
  const sidebarContent = (
    <>
      <div className="flex h-16 items-center border-b border-gray-100 px-4">
        <span className="text-lg font-bold text-gray-900 truncate">{brandName}</span>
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
                    {group.links.map((link) => renderNavLink(link, onClose))}
                  </div>
                )}
              </div>
            );
          })
        ) : sidebarLinks ? (
          <div className="space-y-0.5">
            {sidebarLinks.map((link) => link.to ? renderNavLink(link, onClose) : null)}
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

  return (
    <div className="flex min-h-screen bg-surface-50">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-gray-200 bg-white shadow-card md:flex">
        {sidebarContent}
      </aside>
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 flex-col border-r border-gray-200 bg-white shadow-dropdown transition-transform duration-200 md:hidden ${
          sidebarOpen ? 'flex' : 'hidden -translate-x-full'
        }`}
      >
        {sidebarContent}
      </aside>
      <main className="flex-1 overflow-auto md:pl-64">
        <div className="p-6 md:p-8">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="mb-4 flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 shadow-card md:hidden"
            aria-label="Open menu"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
            </svg>
            Menu
          </button>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
