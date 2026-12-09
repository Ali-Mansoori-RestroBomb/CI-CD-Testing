// client/src/pages/kitchen/useKdsPlan.js
import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';

const POLL_MS = 15000;

export default function useKdsPlan({ restaurantId, socket }) {
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchPlan = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/kds/plan`)
      .then(({ data }) => { setPlan(data); setError(''); })
      .catch(() => setError('Failed to load board'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetchPlan(); }, [fetchPlan]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    const refetch = () => fetchPlan();
    socket.on('order:new', refetch);
    socket.on('order:updated', refetch);
    return () => { socket.off('order:new', refetch); socket.off('order:updated', refetch); };
  }, [socket, restaurantId, fetchPlan]);

  useEffect(() => {
    const id = setInterval(() => fetchPlan(), POLL_MS);
    return () => clearInterval(id);
  }, [fetchPlan]);

  return { plan, loading, error, refetch: fetchPlan };
}
