import { Navigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore.js';

/** Protects restaurant admin routes: any authenticated user with restaurantId (owner or staff). */
export default function ProtectedOwner({ children }) {
  const user = useAuthStore((s) => s.user);
  if (!user) return <Navigate to="/login" replace />;
  if (!user.restaurantId) return <Navigate to="/login" replace />;
  return children;
}
