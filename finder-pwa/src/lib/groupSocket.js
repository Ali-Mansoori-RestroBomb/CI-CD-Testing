// groupSocket — thin wrapper over the Node `/finder` Socket.IO namespace for the
// B3 Group Decision feature. Connects, joins the group room on connect, and
// exposes send/touch + onMessage/onUpdated subscriptions + close.
import { io } from 'socket.io-client';

const URL = import.meta.env.VITE_SOCKET_URL || '';

export function createGroupSocket(shortCode, deviceId) {
  const socket = io(`${URL}/finder`, { transports: ['websocket'], autoConnect: true });
  socket.on('connect', () => socket.emit('group:join', { shortCode }));
  return {
    send: (username, text) => socket.emit('group:send', { shortCode, deviceId, username, text }),
    touch: () => socket.emit('group:touch', { shortCode }),
    onMessage: (cb) => socket.on('group:message', cb),
    onUpdated: (cb) => socket.on('group:updated', cb),
    close: () => socket.close(),
  };
}
