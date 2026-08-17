import ProtectedSuperadmin from '../components/ProtectedSuperadmin.jsx';
import AppLayout from '../components/ui/AppLayout.jsx';
import { useAuthStore } from '../store/authStore.js';

export default function SuperadminLayout() {
  const user = useAuthStore((s) => s.user);

  const links = [
    { to: '/superadmin', label: 'Dashboard' },
    { to: '/superadmin/restaurants', label: 'Restaurants' },
    { to: '/superadmin/groups', label: 'Chains' },
    { to: '/superadmin/support', label: 'Support' },
    { to: '/superadmin/alerts', label: 'Alerts' },
    { to: '/superadmin/payments', label: 'Payments' },
    { to: '/superadmin/pipeline', label: 'Pipeline' },
    { to: '/superadmin/restaurants/new', label: 'Create restaurant' },
    { to: '/superadmin/marketing-kits/new', label: 'Create Marketing Kit' },
    { to: '/superadmin/marketing-kits/leads', label: 'Kit Upsell Leads' },
    { to: '/superadmin/system-health', label: 'System Health' },
    { to: '/superadmin/aggregator/health', label: 'Aggregator Health' },
    { to: '/superadmin/finder-insights', label: 'Finder Insights' },
    { to: '/superadmin/whatsapp', label: 'WhatsApp' },
  ];

  if (user?.role === 'root') {
    links.push({ to: '/superadmin/revenue', label: 'Revenue' });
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
