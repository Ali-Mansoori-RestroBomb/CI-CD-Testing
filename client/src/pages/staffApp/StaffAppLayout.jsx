import { NavLink, Outlet } from 'react-router-dom';
import { useStaffSession } from './StaffSessionContext.js';

const icon = (d) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const ICONS = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  ops: 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9',
  records: 'M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6',
  requests: 'M4 5h16v11H8l-4 4zM8 9h8M8 12h5',
  team: 'M16 11a3 3 0 1 0 0-6M9 11a3 3 0 1 0 0-6M3 20c0-3 3-5 6-5s6 2 6 5M16 15c3 0 5 2 5 5',
};

/** Bottom-tab shell. Tabs follow what /me says this person and outlet can use. */
export default function StaffAppLayout() {
  const { me, signOut } = useStaffSession();
  const tabs = [
    { to: '/staff-app', end: true, label: 'Home', icon: ICONS.home },
    ...(me.sections?.ops ? [{ to: '/staff-app/ops', label: 'Ops', icon: ICONS.ops }] : []),
    { to: '/staff-app/records', label: 'Records', icon: ICONS.records },
    { to: '/staff-app/requests', label: 'Requests', icon: ICONS.requests },
    ...(me.isManager ? [{ to: '/staff-app/team', label: 'Team', icon: ICONS.team }] : []),
  ];
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
        <span className="text-base font-semibold text-slate-900">{me.name || 'Team'}</span>
        <button type="button" onClick={signOut} className="text-sm text-slate-500">Sign out</button>
      </header>
      <main className="flex-1 pb-20"><Outlet /></main>
      <nav className="fixed inset-x-0 bottom-0 flex border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)]">
        {tabs.map((t) => (
          <NavLink
            key={t.to} to={t.to} end={t.end}
            className={({ isActive }) => `flex flex-1 flex-col items-center gap-0.5 py-2 text-xs ${isActive ? 'font-semibold text-slate-900' : 'text-slate-500'}`}
          >
            {icon(t.icon)}
            <span>{t.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
