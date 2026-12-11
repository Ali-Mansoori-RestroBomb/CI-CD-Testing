import { useState, useEffect } from 'react';
import { NavLink, Navigate, Outlet, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore.js';
import { getGroupMe } from '../api/group.js';
import { loggedOutLandingPath } from '../utils/kdsDeviceToken.js';
import GroupBillsAttentionModal from '../components/bills/GroupBillsAttentionModal.jsx';
import { billsPowersFor } from '../pages/group/groupBillsAccess.js';

const navItems = [
  {
    to: '/group',
    label: 'Overview',
    permission: 'overview',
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
    permission: 'reports',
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
    permission: 'finance',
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
    to: '/group/operations',
    label: 'Operations',
    permission: 'operations',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <rect x="6" y="4" width="12" height="16" rx="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M9 4V3h6v1" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M9 10h6M9 14h4" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    to: '/group/marketing',
    label: 'Marketing',
    permission: 'marketing',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <path d="M3 11v2a1 1 0 0 0 1 1h3l4 4V6L7 10H4a1 1 0 0 0-1 1Z" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M16 9a3 3 0 0 1 0 6" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    to: '/group/offers',
    label: 'Offers',
    permission: 'offers',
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
    permission: 'branches:enter',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <rect x="3" y="10" width="7" height="11" rx="1" />
        <rect x="14" y="4" width="7" height="17" rx="1" />
        <path d="M6.5 13.5h.01M6.5 16.5h.01M17.5 7.5h.01M17.5 10.5h.01M17.5 13.5h.01" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    to: '/group/team',
    label: 'Team',
    ownerOnly: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="9.5" cy="7" r="3.5" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.5a4 4 0 0 1 0 7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    to: '/group/history',
    label: 'History',
    // Same tier as Team: the record of who holds power belongs to the
    // person who grants it. Not a permission — no tick list can reveal it.
    ownerOnly: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    to: '/group/bills',
    label: 'Bills',
    // Bare `bills`, `bills:view`, `bills:pay` and `bills:manage` all reveal it
    // (visibleNavFor treats any `bills:*` key as holding the module).
    permission: 'bills',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M9 8h6M9 12h6" strokeLinecap="round" />
      </svg>
    ),
  },
];

/**
 * The nav a chain identity should see.
 *
 * `member` is null for the group owner, who sees everything — their console is
 * unchanged by this feature. For a member, a tab appears only if they hold the
 * module outright, its `:view` key, or any key inside it. Showing a tab that
 * 403s on click reads as a broken app rather than a restricted one.
 */
export function visibleNavFor(member) {
  // Not answered yet: show nothing rather than guessing. Guessing "owner"
  // flashes tabs an executive cannot open; guessing "executive" would flash
  // an empty sidebar at the owner. An empty nav for one frame is the only
  // honest answer, and it is the one that cannot mislead.
  if (member === undefined) return [];
  if (!member) return navItems;
  const perms = member.permissions || [];
  return navItems.filter((item) => {
    // Owner-only is not a permission — see the spec. No tick reveals it.
    if (item.ownerOnly) return false;
    const key = item.permission;
    if (key.includes(':')) return perms.includes(key);
    return perms.some((p) => p === key || p.startsWith(`${key}:`));
  });
}

/**
 * What visibleNavFor should get for a /group/me answer (spec 2026-10-04).
 * The tier decides — not the absence of a member profile, which used to mean
 * "owner". An executive whose profile is missing fails closed to no tabs.
 */
export function navMemberFrom(me) {
  if (!me) return undefined;
  if (me.tier === 'owner') return null;
  return me.member ?? {};
}

export default function GroupLayout() {
  const navigate = useNavigate();
  const [groupName, setGroupName] = useState('Your group');
  // `undefined` means "not answered yet", distinct from `null` = "the owner".
  // Starting at null made every executive see the OWNER's full nav — Team
  // included — for the frame before /group/me resolved. Brief, but it flashes
  // a door they will never be allowed through.
  const [member, setMember] = useState(undefined);

  useEffect(() => {
    let cancelled = false;
    getGroupMe()
      .then((me) => {
        if (cancelled) return;
        if (me?.group?.name) setGroupName(me.group.name);
        setMember(navMemberFrom(me));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const visibleNav = visibleNavFor(member);
  const billsPowers = billsPowersFor(member);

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
          <p className="text-xs text-gray-400">{member?.title || 'Group console'}</p>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {visibleNav.map((item) => (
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
        <GroupBillsAttentionModal enabled={billsPowers.view} canPay={billsPowers.pay} canManage={billsPowers.manage} />
      </div>
    </div>
  );
}
