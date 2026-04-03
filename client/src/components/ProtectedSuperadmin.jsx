import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore.js';

const STORAGE_KEY = 'tableos-auth';

export default function ProtectedSuperadmin({ children }) {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const setAuth = useAuthStore((s) => s.setAuth);
  const [rehydrated, setRehydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const { token: storedToken, user: storedUser } = JSON.parse(raw);
        if (storedToken && storedUser && !useAuthStore.getState().token) {
          setAuth(storedToken, storedUser);
        }
      }
    } catch (_) {}
    setRehydrated(true);
  }, [setAuth]);

  if (!rehydrated) return null;
  if (!token || !user) return <Navigate to="/superadmin/login" replace />;
  if (!['root', 'support', 'sales'].includes(user.role)) return <Navigate to="/superadmin/login" replace />;
  return children;
}
