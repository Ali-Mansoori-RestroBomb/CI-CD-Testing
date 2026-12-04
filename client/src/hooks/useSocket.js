import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuthStore } from '../store/authStore.js';
import { kdsDeviceSession } from '../utils/kdsDeviceToken.js';
import api from '../api/axiosInstance.js';
import { isHubOrigin, socketUrl } from '../services/hubOrigin.js';
import { keepSocketAuthFresh } from '../services/socketAuth.js';

/**
 * A RELATIVE `VITE_API_BASE_URL` ('/api/v1') means the app, the API and the socket
 * share ONE origin — what the dev proxy in vite.config.js arranges, and what a phone
 * needs, since a phone cannot reach this Mac's localhost. Stripping it yields '',
 * which is the right same-origin answer but is FALSY, so an `||` chain fell straight
 * through to the hardcoded localhost:5000 and the socket dialled past the proxy —
 * which is the very pair that config comment tells you to use. On macOS that port is
 * AirPlay Receiver, answering 403 with no CORS header, so it reads like a server bug
 * rather than an address that was never meant to be called.
 */
export function builtInSocket() {
  const explicit = import.meta.env.VITE_SOCKET_URL;
  if (explicit) return explicit;
  const apiBase = import.meta.env.VITE_API_BASE_URL;
  if (apiBase?.startsWith('/')) return window.location.origin;
  if (apiBase) return apiBase.replace(/\/api\/v1.*$/, '');
  return 'http://localhost:5000';
}

const BUILT_IN_SOCKET = builtInSocket();
const SOCKET_URL = socketUrl(BUILT_IN_SOCKET);

export function useSocket() {
  const user = useAuthStore((s) => s.user);
  const kdsToken = kdsDeviceSession(user);
  const [socket, setSocket] = useState(null);

  useEffect(() => {
    /**
     * Third branch: a hub origin. Neither of the two cloud auth paths below applies
     * here — there is no kdsToken (a hub's staff sign in with a normal username/
     * password, not a paired device), and `/auth/socket-token` is not a route the
     * hub serves (it has no JWT to mint either). The hub authenticates HTTP calls
     * with its own session cookie (`rb_hub_auth`, set on `/auth/login`), and its
     * Socket.IO middleware (print-agent-desktop/src/hub/server.js) reads that same
     * cookie straight off the handshake headers — so the socket needs no `auth`
     * payload at all, just `withCredentials: true` so the browser attaches the
     * cookie to the handshake request, same as axios's `withCredentials` does for
     * every other hub call. Checked first, ahead of `kdsToken`/`user`, because on a
     * hub origin neither of those is the right credential even when one happens to
     * be set (e.g. a device token cached from an earlier cloud session).
     */
    if (isHubOrigin()) {
      const hub = io(SOCKET_URL, { withCredentials: true });
      setSocket(hub);
      return () => { hub.disconnect(); setSocket(null); };
    }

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
    let stopKeepingFresh = null;
    const fetchToken = () => api.get('/auth/socket-token').then(({ data }) => data.token);

    fetchToken()
      .then((token) => {
        if (cancelled) return;
        s = io(SOCKET_URL, { auth: { token } });
        // The token lasts 15 minutes and every reconnect reuses it; without this
        // the first reconnect after that is refused and the screen goes deaf for
        // good — no new-order siren — until someone reloads. See socketAuth.js.
        stopKeepingFresh = keepSocketAuthFresh(s, fetchToken);
        setSocket(s);
      })
      .catch((err) => {
        console.error('[useSocket] Failed to fetch socket token:', err.message);
      });

    return () => {
      cancelled = true;
      if (stopKeepingFresh) stopKeepingFresh();
      if (s) s.disconnect();
      setSocket(null);
    };
  }, [user, kdsToken]);

  return socket;
}
