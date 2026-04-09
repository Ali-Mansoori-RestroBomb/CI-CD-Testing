import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuthStore } from '../store/authStore.js';
import api from '../api/axiosInstance.js';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || import.meta.env.VITE_API_BASE_URL?.replace(/\/api\/v1.*$/, '') || 'http://localhost:5000';

export function useSocket() {
  const user = useAuthStore((s) => s.user);
  const [socket, setSocket] = useState(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    let s;

    api.get('/auth/socket-token')
      .then(({ data }) => {
        if (cancelled) return;
        s = io(SOCKET_URL, { auth: { token: data.token } });
        setSocket(s);
      })
      .catch((err) => {
        console.error('[useSocket] Failed to fetch socket token:', err.message);
      });

    return () => {
      cancelled = true;
      if (s) s.disconnect();
      setSocket(null);
    };
  }, [user]);

  return socket;
}
