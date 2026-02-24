import { useState } from 'react';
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
} from '../icons/index.jsx';

const ICON_MAP = {
  '/dashboard': IconDashboard,
  '/analytics': IconChart,
  '/menu': IconMenu,
  '/menu/upsell': IconUpsell,
  '/menu/service-slots': IconClock,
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
  '/captain': IconRoomService,
  '/rooms': IconRoom,
  '/room-orders': IconClipboardList,
  '/staff': IconTeam,
};

export default function AppLayout({ sidebarLinks, brandName = 'TableOS', userEmail, planLabel }) {
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const handleLogout = () => {
    logout();
    navigate(sidebarLinks.some((l) => l.to?.startsWith('/superadmin'))
      ? '/superadmin/login'
      : '/login', { replace: true });
  };

  const SidebarContent = () => (
    <>
      <div className="flex h-16 items-center border-b border-gray-100 px-4">
        <span className="text-lg font-bold text-gray-900">{brandName}</span>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
        {sidebarLinks.map((link) => {
          if (!link.to) return null;
          const Icon = ICON_MAP[link.to];
          return (
            <NavLink
              key={link.to}
              to={link.to}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg py-2.5 pr-3 text-sm font-medium transition duration-200 ${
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
        })}
      </nav>
      <div className="border-t border-gray-100 p-3">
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
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-gray-200 bg-white shadow-card md:flex">
        <SidebarContent />
      </aside>
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden
        />
      )}
      {/* Mobile drawer */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 flex-col border-r border-gray-200 bg-white shadow-dropdown transition-transform duration-200 md:hidden ${
          sidebarOpen ? 'flex' : 'hidden -translate-x-full'
        }`}
      >
        <SidebarContent />
      </aside>
      {/* Main */}
      <main className="flex-1 overflow-auto md:pl-64">
        <div className="p-6 md:p-8">
          {/* Mobile menu button */}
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
