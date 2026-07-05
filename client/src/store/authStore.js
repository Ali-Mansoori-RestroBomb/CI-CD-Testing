import { create } from 'zustand';
import api from '../api/axiosInstance.js';

// Persist the user so an offline reload stays logged in. The auth cookie itself lives
// 7 days server-side; the only bug was treating a network error as "logged out".
const USER_KEY = 'rb-user';
function loadUser() {
  try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; }
}
function saveUser(u) {
  try { u ? localStorage.setItem(USER_KEY, JSON.stringify(u)) : localStorage.removeItem(USER_KEY); } catch { /* ignore */ }
}

export const useAuthStore = create((set) => ({
  user: loadUser(),
  setAuth: (user) => { saveUser(user); set({ user }); },
  logout: async () => {
    saveUser(null);
    set({ user: null });
    try {
      await api.post('/restaurants/sessions/logout');
    } catch (_) { /* ignore */ }
  },
  restoreSession: async () => {
    try {
      const { data } = await api.get('/auth/me');
      saveUser(data.user);
      set({ user: data.user });
      return true;
    } catch (err) {
      // Real 401 (server reachable, session invalid) → clear.
      // Network error (offline) → KEEP the last-known user so the app stays usable offline.
      if (err?.response?.status === 401) {
        saveUser(null);
        set({ user: null });
        return false;
      }
      const cached = loadUser();
      set({ user: cached });
      return !!cached;
    }
  },
  isOwner: () => useAuthStore.getState().user?.role === 'owner',
  isSuperadmin: () => ['root', 'support', 'sales'].includes(useAuthStore.getState().user?.role),
}));
