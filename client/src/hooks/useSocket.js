import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuthStore } from '../store/authStore.js';
import { kdsDeviceSession } from '../utils/kdsDeviceToken.js';
import api from '../api/axiosInstance.js';
import { socketUrl } from '../services/hubOrigin.js';

const BUILT_IN_SOCKET = import.meta.env.VITE_SOCKET_URL
  || import.meta.env.VITE_API_BASE_URL?.replace(/\/api\/v1.*$/, '')
  || 'http://localhost:5000';
const SOCKET_URL = socketUrl(BUILT_IN_SOCKET);

export function useSocket() {
  const user = useAuthStore((s) => s.user);
  const kdsToken = kdsDeviceSession(user);
  const [socket, setSocket] = useState(null);

  useEffect(() => {
    /**
     * A paired kitchen screen authenticates the socket with the same device token
     * it uses over HTTP — there is no user behind it and no JWT to mint, and
     * `/auth/socket-token` is not one of the routes a device may call. The
     * handshake in the server's `sockets/order.socket.js` already accepts this:
     * the screen joins `kds:${rid}` (deliberately NOT the shared restaurant room)
     * and receives the board's events, mirrored.
     */
    if (kdsToken) {
      const screen = io(SOCKET_URL, { auth: { kdsToken } });
      setSocket(screen);
      return () => { screen.disconnect(); setSocket(null); };
    }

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
  }, [user, kdsToken]);

  return socket;
}
