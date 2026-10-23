import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import axiosInstance, { STAFF_APP_SESSION_EXPIRED } from '../../api/axiosInstance.js';
import { staffApp, loadSession, clearSession } from '../../api/staffApp.js';
import { registerPush } from '../../services/nativeBridge.js';
import { StaffSessionContext } from './StaffSessionContext.js';
import StaffAppLogin from './StaffAppLogin.jsx';
import StaffAppLayout from './StaffAppLayout.jsx';
import HomePage from './HomePage.jsx';
import MyOpsPage from './MyOpsPage.jsx';
import RecordsPage from './RecordsPage.jsx';
import RequestsPage from './RequestsPage.jsx';
import TeamPage from './team/TeamPage.jsx';
import NotSwitchedOn from './NotSwitchedOn.jsx';

/**
 * /staff-app/* — the screens the Android shell loads. Outside the dashboard
 * layout and its Zustand session on purpose: the cookie is the session, and
 * `GET /me` is how the app learns who it is. A 401 (or no stored outlet) is
 * the sign-in screen.
 */
export default function StaffAppRoutes() {
  const [state, setState] = useState({ phase: 'loading', me: null });

  const [expired, setExpired] = useState(false);
  // A request made while signed in came back 401: ask for the password over the top of the
  // screen, which stays mounted underneath so nothing typed is lost.
  useEffect(() => {
    const on = () => setExpired(true);
    window.addEventListener(STAFF_APP_SESSION_EXPIRED, on);
    return () => window.removeEventListener(STAFF_APP_SESSION_EXPIRED, on);
  }, []);


  const load = useCallback(async () => {
    if (!loadSession()?.restaurantId) { setState({ phase: 'login', me: null }); return; }
    try {
      const me = await staffApp.me();
      setExpired(false);
      setState({ phase: 'ready', me });
      registerPush(staffApp.registerDevice);
    } catch (err) {
      const status = err?.response?.status;
      // 401/403 mean "sign in". 404 is the staff-app flag being off for this outlet: a login form
      // would loop (sign in, 404, sign in). A network drop must not throw away a 30-day login.
      if (status === 404) setState({ phase: 'off', me: null });
      else setState(status === 401 || status === 403 ? { phase: 'login', me: null } : { phase: 'error', me: null });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const signOut = useCallback(async () => {
    // The sessions router is mounted under /restaurants (restaurant.routes.js), same path the dashboard's
    // authStore uses; revoking the Session is also what stops pushes to this phone (fcm.service.js).
    try { await axiosInstance.post('/restaurants/sessions/logout'); } catch { /* the local sign-out below still stands */ }
    clearSession();
    setState({ phase: 'login', me: null });
  }, []);

  if (state.phase === 'off') return <NotSwitchedOn />;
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
      {expired && state.phase === 'ready' && (
        <div className="fixed inset-0 z-50 overflow-auto bg-slate-50">
          <p className="px-6 pt-6 text-center text-slate-700">Sign in again to carry on. Nothing you typed is lost.</p>
          {/* Reload /me: whoever signed in may not be who was signed in before. */}
          <StaffAppLogin onSignedIn={load} />
        </div>
      )}
      {/* Keyed by person: the same person signing back in keeps the screen (and anything
          typed); a different person gets fresh screens, never the last person's data. */}
      <Routes key={me.id}>
        <Route element={<StaffAppLayout />}>
          <Route index element={<HomePage />} />
          {me.sections?.ops && <Route path="ops" element={<MyOpsPage />} />}
          <Route path="records" element={<RecordsPage />} />
          <Route path="requests" element={<RequestsPage />} />
          {me.isManager && <Route path="team/*" element={<TeamPage />} />}
          <Route path="*" element={<Navigate to="/staff-app" replace />} />
        </Route>
      </Routes>
    </StaffSessionContext.Provider>
  );
}
