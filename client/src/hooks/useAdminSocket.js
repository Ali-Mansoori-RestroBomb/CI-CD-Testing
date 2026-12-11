import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL
  || import.meta.env.VITE_API_BASE_URL?.replace(/\/api\/v1.*$/, '')
  || 'http://localhost:5000';

/**
 * Super Admin live channel, one socket per mounted caller. Authenticated by the
 * rb_auth cookie on the handshake (server: sockets/support.socket.js), hence
 * withCredentials. Returns null until the effect has created the socket.
 */
export function useAdminSocket() {
  const [socket, setSocket] = useState(null);
  useEffect(() => {
    const s = io(`${SOCKET_URL}/admin`, { withCredentials: true });
    setSocket(s);
    return () => { s.disconnect(); setSocket(null); };
  }, []);
  return socket;
}
