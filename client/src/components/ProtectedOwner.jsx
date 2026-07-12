import { Navigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore.js';

/** Protects restaurant admin routes: any authenticated user with restaurantId (owner or staff). */
export default function ProtectedOwner({ children }) {
  const user = useAuthStore((s) => s.user);
  if (!user) return <Navigate to="/login" replace />;
  // A chain group owner has no restaurantId. When they leave a branch ("Back to group"),
  // the store flips to group_owner mid-render — send them to the group console, not /login.
  if (!user.restaurantId) return <Navigate to={user.role === 'group_owner' ? '/group' : '/login'} replace />;
  return children;
}
