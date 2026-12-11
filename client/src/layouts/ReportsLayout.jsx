import { NavLink, Outlet } from 'react-router-dom';
import { useAuthStore } from '../store/authStore.js';

const TABS = [
  { to: '/reports/sales', label: 'Sales' },
  { to: '/reports/gst', label: 'GST' },
  { to: '/reports/pnl', label: 'P&L' },
  { to: '/reports/shifts', label: 'Day Close' },
  { to: '/reports/expenses', label: 'Expenses' },
  { to: '/reports/giveaways', label: 'Bogus punch', roles: ['owner', 'manager'] },
  { to: '/reports/offers', label: 'Offers', roles: ['owner', 'manager'] },
  // Owner/manager-only monthly audit ledger — hidden from accountant.
  { to: '/reports/master', label: 'Master Register', roles: ['owner', 'manager'] },
];

export default function ReportsLayout() {
  const role = useAuthStore((s) => s.user?.role);
  const tabs = TABS.filter((t) => !t.roles || t.roles.includes(role));
  return (
    <div>
      {/* Tab bar — wraps naturally on desktop; on mobile it scrolls horizontally (8 tabs
          don't fit) with the scrollbar hidden and tabs breaking out to the screen edge. */}
      <div className="border-b border-gray-200 mb-4">
        <nav className="flex gap-6 px-4 max-md:gap-4 max-md:flex-nowrap max-md:overflow-x-auto max-md:-mx-4 max-md:px-4 max-md:[&::-webkit-scrollbar]:hidden">
          {tabs.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              className={({ isActive }) =>
                `shrink-0 whitespace-nowrap py-3 text-sm font-medium border-b-2 ${
                  isActive
                    ? 'border-primary-600 text-primary-600'
                    : 'border-transparent text-gray-600 hover:text-gray-900'
                }`
              }
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
      </div>
      <Outlet />
    </div>
  );
}
