import axios from 'axios';
import { useAuthStore } from '../store/authStore.js';

const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';

const axiosInstance = axios.create({
  baseURL,
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,
});

axiosInstance.interceptors.response.use(
  (res) => res,
  (err) => {
    const url = err.config?.url || '';
    // Don't redirect on auth bootstrapping or logout calls — prevents infinite loops
    if (err.response?.status === 401 && !url.includes('/auth/me') && !url.includes('/sessions/logout')) {
      useAuthStore.getState().logout();
      const path = window.location.pathname;
      if (path.startsWith('/superadmin')) {
        window.location.href = '/superadmin/login';
      } else {
        window.location.href = '/login';
      }
    }
    return Promise.reject(err);
  }
);

export default axiosInstance;
