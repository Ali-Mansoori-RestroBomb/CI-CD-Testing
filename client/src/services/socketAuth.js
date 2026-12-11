/**
 * Keep a signed-in dashboard's live connection alive past its token.
 *
 * The socket logs in with a short-lived token from GET /auth/socket-token
 * (15 minutes, auth.controller.js getSocketToken). Socket.IO reuses the SAME
 * token on every automatic reconnect. So after 15 minutes, any Wi-Fi blip, a
 * phone screen locking, or an API restart made the device reconnect with an
 * expired token. The server refuses it with `socket.disconnect(true)`, and the
 * client never retries after a server disconnect ("io server disconnect").
 *
 * The screen then stayed offline for good: no `notification:new`, so no new-order
 * siren, while the order list still updated from its own timer, so nothing looked
 * broken. La Tinns, Dec 2026: customer orders sat unheard for 1.5 to 7 minutes,
 * between orders accepted in seconds, until someone reloaded the page.
 *
 * Two parts, both needed:
 *   1. Refresh the token every `refreshMs` while the screen is open, so a
 *      normal reconnect always carries a valid one.
 *   2. When the server still refuses one (a laptop that slept past the
 *      refresh, say), fetch a fresh token and reconnect, backing off up to
 *      `maxBackoffMs`. A disconnect the client asked for is left alone.
 *
 * @param {object} socket  a socket.io-client Socket (needs on/off/connect/auth)
 * @param {() => Promise<string>} fetchToken  resolves to a fresh token
 * @param {{ refreshMs?: number, firstBackoffMs?: number, maxBackoffMs?: number }} [opts]
 * @returns {() => void} stop — clears timers and listeners (call on unmount)
 */
export function keepSocketAuthFresh(socket, fetchToken, {
  refreshMs = 10 * 60 * 1000,
  firstBackoffMs = 1000,
  maxBackoffMs = 30 * 1000,
} = {}) {
  let stopped = false;
  let backoff = firstBackoffMs;
  let retryTimer = null;

  const refresh = async () => {
    const token = await fetchToken();
    if (!stopped && token) socket.auth = { token };
    return token;
  };

  const refreshTimer = setInterval(() => { refresh().catch(() => {}); }, refreshMs);

  const onConnect = () => { backoff = firstBackoffMs; };

  const onDisconnect = (reason) => {
    // Only the server refusing us is a dead end. Every other reason (network
    // drop, ping timeout, transport close) Socket.IO retries by itself, and a
    // reason of "io client disconnect" means we closed it on purpose.
    if (reason !== 'io server disconnect' || stopped) return;
    const wait = backoff;
    backoff = Math.min(backoff * 2, maxBackoffMs);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(async () => {
      if (stopped) return;
      try { await refresh(); } catch { /* try with what we have; the next refusal backs off again */ }
      if (!stopped) socket.connect();
    }, wait);
  };

  socket.on('connect', onConnect);
  socket.on('disconnect', onDisconnect);

  return () => {
    stopped = true;
    clearInterval(refreshTimer);
    clearTimeout(retryTimer);
    socket.off?.('connect', onConnect);
    socket.off?.('disconnect', onDisconnect);
  };
}
