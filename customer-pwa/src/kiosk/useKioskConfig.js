/**
 * useKioskConfig — reads the public kiosk-config for a restaurant.
 *
 * Backed by `GET /public/restaurants/:restaurantId/kiosk-config`, built in
 * Task 3. Returns `{ enabled: false }` (plus loading/error flags here) when
 * kiosk mode isn't configured or enabled for the restaurant.
 */
import { useEffect, useState } from 'react';
import { api } from '../api.js';

export function useKioskConfig(restaurantId) {
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!restaurantId) {
      setConfig(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .get(`/public/restaurants/${restaurantId}/kiosk-config`)
      .then((res) => {
        if (cancelled) return;
        setConfig(res.data);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err);
        setConfig(null);
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [restaurantId]);

  return { config, loading, error };
}
