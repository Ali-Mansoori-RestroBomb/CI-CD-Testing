import { useState, useEffect } from 'react';
import { NavLink, Navigate, Outlet, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore.js';
import { getGroupMe } from '../api/group.js';
import { loggedOutLandingPath } from '../utils/kdsDeviceToken.js';

const navItems = [
  {
    to: '/group',
    label: 'Overview',
    end: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <path d="M3 10.5 12 3l9 7.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M5 9.5V21h14V9.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    to: '/group/reports',
    label: 'Reports',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <path d="M4 19V5" strokeLinecap="round" />
        <path d="M4 19h16" strokeLinecap="round" />
        <path d="M8 15v-4M12 15V9M16 15v-7" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    to: '/group/finance',
    label: 'Finance',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <rect x="3" y="7" width="18" height="12" rx="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M3 10h18" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M7 15h3" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="16.5" cy="15" r="1.25" />
      </svg>
    ),
  },
  {
    to: '/group/offers',
    label: 'Offers',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <path
          d="M20 12 12.6 4.6a2 2 0 0 0-1.4-.6H5a1 1 0 0 0-1 1v6.2a2 2 0 0 0 .6 1.4L12 20l8-8Z"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="8.5" cy="8.5" r="1.25" />
      </svg>
    ),
  },
  {
    to: '/group/branches',
    label: 'Branches',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <rect x="3" y="10" width="7" height="11" rx="1" />
        <rect x="14" y="4" width="7" height="17" rx="1" />
        <path d="M6.5 13.5h.01M6.5 16.5h.01M17.5 7.5h.01M17.5 10.5h.01M17.5 13.5h.01" strokeLinecap="round" />
      </svg>
    ),
  },
];

export default function GroupLayout() {
  const navigate = useNavigate();
  const [groupName, setGroupName] = useState('Your group');

  useEffect(() => {
    let cancelled = false;
    getGroupMe()
      .then((me) => {
        if (!cancelled && me?.group?.name) setGroupName(me.group.name);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  if (!useAuthStore.getState().isGroup()) {
    // Same shared rule as ProtectedOwner: anyone with a session goes to /login as
    // before; a paired kitchen screen goes back to its board rather than being
    // shown a login form it can never fill in.
    return <Navigate to={loggedOutLandingPath(useAuthStore.getState().user)} replace />;
  }

  const handleLogout = async () => {
    await useAuthStore.getState().logout();
    navigate('/login');
  };

  return (
    <div className="flex min-h-screen bg-gray-50">
      <aside className="flex w-56 flex-shrink-0 flex-col border-r border-gray-200 bg-white">
        <div className="border-b border-gray-100 px-4 py-4">
          <p className="truncate text-sm font-bold text-gray-900">{groupName}</p>
          <p className="text-xs text-gray-400">Group console</p>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive ? 'bg-primary-50 text-primary-700' : 'text-gray-600 hover:bg-gray-100'
                }`
              }
            >
              {item.icon}
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="flex flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-gray-200 bg-white px-4 py-3 sm:px-6">
          <h1 className="text-base font-semibold text-gray-900">{groupName}</h1>
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-100"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M16 17l5-5-5-5" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M21 12H9" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Log out
          </button>
        </header>

        <main className="flex-1">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
