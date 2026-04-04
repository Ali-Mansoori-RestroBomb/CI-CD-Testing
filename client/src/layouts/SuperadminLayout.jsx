import ProtectedSuperadmin from '../components/ProtectedSuperadmin.jsx';
import AppLayout from '../components/ui/AppLayout.jsx';
import { useAuthStore } from '../store/authStore.js';

export default function SuperadminLayout() {
  const user = useAuthStore((s) => s.user);

  const links = [
    { to: '/superadmin', label: 'Dashboard' },
    { to: '/superadmin/restaurants', label: 'Restaurants' },
    { to: '/superadmin/support', label: 'Support' },
    { to: '/superadmin/alerts', label: 'Alerts' },
    { to: '/superadmin/leads', label: 'Leads' },
    { to: '/superadmin/restaurants/new', label: 'Create restaurant' },
  ];

  if (user?.role === 'root') {
    links.push({ to: '/superadmin/admins', label: 'Admins' });
  }

  return (
    <ProtectedSuperadmin>
      <AppLayout
        sidebarLinks={links}
        brandName="RestroBomb Admin"
      />
    </ProtectedSuperadmin>
  );
}
