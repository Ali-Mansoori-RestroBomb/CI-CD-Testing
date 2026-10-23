import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useStaffSession } from '../StaffSessionContext.js';
import NotSwitchedOn from '../NotSwitchedOn.jsx';
import TeamTodayPage from './TeamTodayPage.jsx';
import TeamOpsPage from './TeamOpsPage.jsx';
import ApprovalsPage from './ApprovalsPage.jsx';

/** /staff-app/team/* — Today, Ops, Approvals. Manager and supervisor only (the route is not registered otherwise). */
export default function TeamPage() {
  const { me } = useStaffSession();
  // Today and Approvals are HR; Ops is Ops. The first tab that exists is where /team lands.
  const tabs = [
    ...(me.sections?.hr ? [{ to: '/staff-app/team/today', label: 'Today' }] : []),
    ...(me.sections?.ops ? [{ to: '/staff-app/team/ops', label: 'Ops' }] : []),
    ...(me.sections?.hr ? [{ to: '/staff-app/team/approvals', label: 'Approvals' }] : []),
  ];
  const first = tabs[0]?.to;
  return (
    <div>
      <nav aria-label="Team" className="flex border-b border-slate-200 bg-white">
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to}
            className={({ isActive }) => `flex-1 py-3 text-center text-sm ${isActive ? 'border-b-2 border-slate-900 font-semibold text-slate-900' : 'text-slate-500'}`}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Routes>
        {first && <Route index element={<Navigate to={first} replace />} />}
        {me.sections?.hr && <Route path="today" element={<TeamTodayPage />} />}
        {me.sections?.ops && <Route path="ops" element={<TeamOpsPage />} />}
        {me.sections?.hr && <Route path="approvals" element={<ApprovalsPage />} />}
        <Route path="*" element={first ? <Navigate to={first} replace /> : <NotSwitchedOn />} />
      </Routes>
    </div>
  );
}
