import { Navigate, useLocation } from 'react-router-dom';
import ProtectedSuperadmin from '../components/ProtectedSuperadmin.jsx';
import AppLayout from '../components/ui/AppLayout.jsx';
import { useAuthStore } from '../store/authStore.js';
import { navGroupsForUser, mobileTabsForUser, canAccess, homePathForUser } from '../config/superadminNav.js';

export default function SuperadminLayout() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const { pathname } = useLocation();

  // Both derived from one registry: grouped + role-filtered for the sidebar,
  // rank-ordered for the phone tab bar. Passing bottomTabs is what makes the
  // mobile "More" button render at all — without it MobileBottomNav returns
  // null and superadmin has no navigation whatsoever below 768px.
  const sidebarGroups = navGroupsForUser(user);
  const bottomTabs = mobileTabsForUser(user);

  // Route guard, from the same registry. A typed URL outside the admin's
  // permissions used to mount the page, whose API calls the server refused
  // with 403 — an empty page and error toasts. The server stays the real
  // gate; this only stops the page from mounting.
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (user && !canAccess(user, path)) {
    const home = homePathForUser(user);
    if (home && home !== path) return <Navigate to={home} replace />;
    return (
      <ProtectedSuperadmin>
        <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
          <div className="max-w-sm text-center">
            <h1 className="text-lg font-semibold text-gray-900">No access</h1>
            <p className="mt-2 text-sm text-gray-600">
              No pages are enabled for your account yet. Ask a root admin to grant you a permission.
            </p>
            <button type="button" onClick={logout} className="mt-4 text-sm font-medium text-indigo-600 hover:underline">
              Log out
            </button>
          </div>
        </div>
      </ProtectedSuperadmin>
    );
  }

  return (
    <ProtectedSuperadmin>
      <AppLayout
        sidebarGroups={sidebarGroups}
        bottomTabs={bottomTabs}
        brandName="RestroBomb Admin"
        userEmail={user?.email}
        planLabel={user?.role ? user.role.toUpperCase() : null}
      />
    </ProtectedSuperadmin>
  );
}
