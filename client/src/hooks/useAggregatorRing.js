import { useEffect, useRef, useState } from 'react';
import { useSocket } from './useSocket.js';

/**
 * Subscribe to aggregator ring events for one screen and ring an audible
 * alarm while an order is pending approval.
 *
 * screen: 'kds' | 'dashboard' | 'tablemap' | 'orders'
 * Returns { pendingOrder, secondsRemaining, dismiss }.
 */
export default function useAggregatorRing({ screen }) {
  const socket = useSocket();
  const [pendingOrder, setPendingOrder] = useState(null);
  const [secondsRemaining, setSecondsRemaining] = useState(120);
  const audioRef = useRef(null);
  const beepRef = useRef(null);
  const ringEndedRef = useRef(false);

  useEffect(() => {
    if (!socket || !screen) return undefined;

    const register = () => socket.emit('screen:register', { screen });
    if (socket.connected) register();
    socket.on('connect', register);

    const onNew = (payload) => {
      setPendingOrder(payload);
      setSecondsRemaining(120);
      ringEndedRef.current = false;
      if (!audioRef.current) {
        audioRef.current = new Audio('/sounds/aggregator-ring.mp3');
        audioRef.current.loop = true;
      }
      audioRef.current.currentTime = 0;
      audioRef.current.play().catch(() => {});
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.pause();
          ringEndedRef.current = true;
        }
      }, 80_000);
    };

    const onRing = ({ orderId, secondsRemaining: remaining }) => {
      setPendingOrder((p) => (p && p.orderId === orderId ? p : p));
      if (typeof remaining === 'number') setSecondsRemaining(remaining);
      if (ringEndedRef.current) {
        if (!beepRef.current) beepRef.current = new Audio('/sounds/aggregator-ring.mp3');
        beepRef.current.currentTime = 0;
        beepRef.current.play().catch(() => {});
        setTimeout(() => beepRef.current?.pause(), 600);
      }
    };

    const onRingDone = ({ orderId }) => {
      setPendingOrder((p) => (p?.orderId === orderId ? null : p));
      if (audioRef.current) audioRef.current.pause();
      if (beepRef.current) beepRef.current.pause();
    };

    socket.on('order:new_aggregator', onNew);
    socket.on('aggregator:ring', onRing);
    socket.on('aggregator:ring_done', onRingDone);

    return () => {
      socket.off('connect', register);
      socket.off('order:new_aggregator', onNew);
      socket.off('aggregator:ring', onRing);
      socket.off('aggregator:ring_done', onRingDone);
      socket.emit('screen:deregister');
      if (audioRef.current) audioRef.current.pause();
      if (beepRef.current) beepRef.current.pause();
    };
  }, [socket, screen]);

  const dismiss = () => setPendingOrder(null);
  return { pendingOrder, secondsRemaining, dismiss };
}
