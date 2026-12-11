import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';

/**
 * Live rider events. Authenticates with the httpOnly rider cookie — hence
 * withCredentials; there is no token in JS to send.
 *
 * The 15s poll in DeliveriesPage stays as the floor: sockets drop, and the app
 * must still work when this never connects.
 */
export function useRiderSocket(onEvent) {
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    const socket = io(`${SOCKET_URL}/rider`, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });
    const fwd = (kind) => (payload) => handler.current?.({ ...payload, kind });
    const onAssigned = fwd('assigned');
    const onUnassigned = fwd('unassigned');
    const onDispatched = fwd('dispatched');
    socket.on('delivery:assigned', onAssigned);
    socket.on('delivery:unassigned', onUnassigned);
    socket.on('delivery:dispatched', onDispatched);
    return () => {
      socket.off('delivery:assigned', onAssigned);
      socket.off('delivery:unassigned', onUnassigned);
      socket.off('delivery:dispatched', onDispatched);
      socket.disconnect();
    };
  }, []);
}
