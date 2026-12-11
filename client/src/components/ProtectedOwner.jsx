import { Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '../store/authStore.js';
import { loggedOutLandingPath, KDS_ROUTE } from '../utils/kdsDeviceToken.js';

/** Protects restaurant admin routes: any authenticated user with restaurantId (owner or staff). */
export default function ProtectedOwner({ children }) {
  const user = useAuthStore((s) => s.user);
  const { pathname } = useLocation();

  if (!user) {
    /**
     * A paired kitchen screen (Android TV) — no user, no cookie, a device token —
     * gets the board and nothing else. The server's eight-route allowlist is what
     * actually enforces that; this is the browser half agreeing with it, so a
     * screen that wandered off /kitchen lands back on the board instead of a
     * dashboard page whose every fetch would 401.
     *
     * Reached only when there is no user at all, so a logged-in human still goes
     * straight to /login whatever is in their localStorage.
     */
    const landing = loggedOutLandingPath(user);
    if (landing === KDS_ROUTE && pathname === KDS_ROUTE) return children;
    return <Navigate to={landing} replace />;
  }
  // A chain group owner has no restaurantId. When they leave a branch ("Back to group"),
  // the store flips to group_owner mid-render — send them to the group console, not /login.
  if (!user.restaurantId) return <Navigate to={user.role === 'group_owner' ? '/group' : '/login'} replace />;
  return children;
}
