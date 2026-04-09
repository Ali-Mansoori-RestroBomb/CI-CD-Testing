import { create } from 'zustand';
import api from '../api/axiosInstance.js';

export const useAuthStore = create((set) => ({
  user: null,
  setAuth: (user) => set({ user }),
  logout: async () => {
    set({ user: null });
    try {
      await api.post('/restaurants/sessions/logout');
    } catch (_) {}
  },
  restoreSession: async () => {
    try {
      const { data } = await api.get('/auth/me');
      set({ user: data.user });
      return true;
    } catch {
      set({ user: null });
      return false;
    }
  },
  isOwner: () => {
    const state = useAuthStore.getState();
    return state.user?.role === 'owner';
  },
  isSuperadmin: () => {
    const state = useAuthStore.getState();
    return ['root', 'support', 'sales'].includes(state.user?.role);
  },
}));
