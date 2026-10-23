import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useStaffSession } from '../StaffSessionContext.js';
import TeamTodayPage from './TeamTodayPage.jsx';
import TeamOpsPage from './TeamOpsPage.jsx';
import ApprovalsPage from './ApprovalsPage.jsx';

/** /staff-app/team/* — Today, Ops, Approvals. Manager and supervisor only (the route is not registered otherwise). */
export default function TeamPage() {
  const { me } = useStaffSession();
  const tabs = [
    { to: '/staff-app/team', end: true, label: 'Today' },
    ...(me.sections?.ops ? [{ to: '/staff-app/team/ops', label: 'Ops' }] : []),
    { to: '/staff-app/team/approvals', label: 'Approvals' },
  ];
  return (
    <div>
      <nav aria-label="Team" className="flex border-b border-slate-200 bg-white">
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end}
            className={({ isActive }) => `flex-1 py-3 text-center text-sm ${isActive ? 'border-b-2 border-slate-900 font-semibold text-slate-900' : 'text-slate-500'}`}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<TeamTodayPage />} />
        {me.sections?.ops && <Route path="ops" element={<TeamOpsPage />} />}
        <Route path="approvals" element={<ApprovalsPage />} />
        <Route path="*" element={<Navigate to="/staff-app/team" replace />} />
      </Routes>
    </div>
  );
}
