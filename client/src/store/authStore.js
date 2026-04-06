import { create } from 'zustand';
import { persist } from 'zustand/middleware';

function parseJwtPayload(token) {
  try {
    const base64 = token.split('.')[1];
    if (!base64) return null;
    return JSON.parse(atob(base64));
  } catch {
    return null;
  }
}

export const useAuthStore = create(
  persist(
    (set) => ({
      token: null,
      user: null,
      setAuth: (token, user) => set({ token, user }),
      setUserFromToken: (token) => {
        const payload = parseJwtPayload(token);
        const user = payload
          ? {
              id: payload.id,
              email: payload.email,
              role: payload.role,
              restaurantId: payload.restaurantId || null,
            }
          : null;
        set({ token, user });
      },
      logout: () => {
        // Fire-and-forget: revoke the session server-side
        const { token } = useAuthStore.getState();
        if (token) {
          const base = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';
          fetch(`${base}/restaurants/sessions/logout`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          }).catch(() => {});
        }
        set({ token: null, user: null });
      },
      isOwner: () => {
        const state = useAuthStore.getState();
        return state.user?.role === 'owner';
      },
      isSuperadmin: () => {
        const state = useAuthStore.getState();
        return ['root', 'support', 'sales'].includes(state.user?.role);
      },
    }),
    {
      name: 'tableos-auth',
      partialize: (s) => ({ token: s.token, user: s.user }),
    }
  )
);
