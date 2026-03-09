import ProtectedSuperadmin from '../components/ProtectedSuperadmin.jsx';
import AppLayout from '../components/ui/AppLayout.jsx';

const SUPERADMIN_LINKS = [
  { to: '/superadmin', label: 'Dashboard' },
  { to: '/superadmin/restaurants', label: 'Restaurants' },
  { to: '/superadmin/leads', label: 'Leads' },
  { to: '/superadmin/restaurants/new', label: 'Create restaurant' },
  { to: '/superadmin/complaints', label: 'Complaints' },
];

export default function SuperadminLayout() {
  return (
    <ProtectedSuperadmin>
      <AppLayout
        sidebarLinks={SUPERADMIN_LINKS}
        brandName="RestroBomb Admin"
      />
    </ProtectedSuperadmin>
  );
}
