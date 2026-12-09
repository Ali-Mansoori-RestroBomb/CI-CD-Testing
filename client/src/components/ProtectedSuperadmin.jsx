import { Navigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore.js';

export default function ProtectedSuperadmin({ children }) {
  const user = useAuthStore((s) => s.user);
  if (!user) return <Navigate to="/superadmin/login" replace />;
  if (!['root', 'support', 'sales'].includes(user.role)) return <Navigate to="/superadmin/login" replace />;
  return children;
}
