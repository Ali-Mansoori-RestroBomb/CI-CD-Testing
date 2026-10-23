import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import axiosInstance from '../../api/axiosInstance.js';
import { staffApp, loadSession, clearSession } from '../../api/staffApp.js';
import { registerPush } from '../../services/nativeBridge.js';
import { StaffSessionContext } from './StaffSessionContext.js';
import StaffAppLogin from './StaffAppLogin.jsx';
import StaffAppLayout from './StaffAppLayout.jsx';
import HomePage from './HomePage.jsx';
import MyOpsPage from './MyOpsPage.jsx';
import RecordsPage from './RecordsPage.jsx';
import RequestsPage from './RequestsPage.jsx';
import TeamPlaceholder from './TeamPlaceholder.jsx';

/**
 * /staff-app/* — the screens the Android shell loads. Outside the dashboard
 * layout and its Zustand session on purpose: the cookie is the session, and
 * `GET /me` is how the app learns who it is. A 401 (or no stored outlet) is
 * the sign-in screen.
 */
export default function StaffAppRoutes() {
  const [state, setState] = useState({ phase: 'loading', me: null });

  const load = useCallback(async () => {
    if (!loadSession()?.restaurantId) { setState({ phase: 'login', me: null }); return; }
    try {
      const me = await staffApp.me();
      setState({ phase: 'ready', me });
      registerPush(staffApp.registerDevice);
    } catch (err) {
      const status = err?.response?.status;
      // Only a refused session means "sign in"; a network drop must not throw away a 30-day login.
      setState(status === 401 || status === 403 || status === 404 ? { phase: 'login', me: null } : { phase: 'error', me: null });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const signOut = useCallback(async () => {
    try { await axiosInstance.post('/sessions/logout'); } catch { /* the local sign-out below still stands */ }
    clearSession();
    setState({ phase: 'login', me: null });
  }, []);

  if (state.phase === 'loading') return <p className="p-6 text-slate-500">Loading…</p>;
  if (state.phase === 'login') return <StaffAppLogin onSignedIn={() => { setState({ phase: 'loading', me: null }); load(); }} />;
  if (state.phase === 'error') {
    return (
      <div className="p-6 text-center">
        <p className="text-slate-700">Could not reach the server.</p>
        <button type="button" onClick={() => { setState({ phase: 'loading', me: null }); load(); }} className="mt-4 rounded-lg bg-slate-900 px-5 py-3 text-white">Try again</button>
      </div>
    );
  }

  const { me } = state;
  return (
    <StaffSessionContext.Provider value={{ me, signOut }}>
      <Routes>
        <Route element={<StaffAppLayout />}>
          <Route index element={<HomePage />} />
          {me.sections?.ops && <Route path="ops" element={<MyOpsPage />} />}
          <Route path="records" element={<RecordsPage />} />
          <Route path="requests" element={<RequestsPage />} />
          {me.isManager && <Route path="team" element={<TeamPlaceholder />} />}
          <Route path="*" element={<Navigate to="/staff-app" replace />} />
        </Route>
      </Routes>
    </StaffSessionContext.Provider>
  );
}
