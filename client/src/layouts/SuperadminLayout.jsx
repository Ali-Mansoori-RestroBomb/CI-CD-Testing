import ProtectedSuperadmin from '../components/ProtectedSuperadmin.jsx';
import AppLayout from '../components/ui/AppLayout.jsx';
import { useAuthStore } from '../store/authStore.js';
import { navGroupsForUser, mobileTabsForUser } from '../config/superadminNav.js';

export default function SuperadminLayout() {
  const user = useAuthStore((s) => s.user);

  // Both derived from one registry: grouped + role-filtered for the sidebar,
  // rank-ordered for the phone tab bar. Passing bottomTabs is what makes the
  // mobile "More" button render at all — without it MobileBottomNav returns
  // null and superadmin has no navigation whatsoever below 768px.
  const sidebarGroups = navGroupsForUser(user);
  const bottomTabs = mobileTabsForUser(user);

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
