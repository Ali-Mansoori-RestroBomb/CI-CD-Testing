import { NavLink, Outlet } from 'react-router-dom';

const TABS = [
  { to: '/reports/sales', label: 'Sales' },
  { to: '/reports/gst', label: 'GST' },
  { to: '/reports/pnl', label: 'P&L' },
  { to: '/reports/shifts', label: 'Day Close' },
  { to: '/reports/expenses', label: 'Expenses' },
];

export default function ReportsLayout() {
  return (
    <div>
      <div className="border-b border-gray-200 mb-4">
        <nav className="flex gap-6 px-4">
          {TABS.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              className={({ isActive }) =>
                `py-3 text-sm font-medium border-b-2 ${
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
