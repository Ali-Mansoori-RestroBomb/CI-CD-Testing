import { useState, useEffect } from 'react';

export function useParkedCarts(restaurantId) {
  const [parked, setParked] = useState([]);
  const storageKey = `rb_parked_${restaurantId}`;

  function generateId() {
    return crypto.randomUUID?.() ?? String(performance.now());
  }

  useEffect(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        setParked(Array.isArray(parsed) ? parsed : []);
      }
    } catch (e) {
      setParked([]);
    }
  }, [storageKey]);

  function park(cart) {
    const entry = {
      id: generateId(),
      cart,
      at: new Date().toISOString(),
    };
    const updated = [...parked, entry];
    setParked(updated);
    localStorage.setItem(storageKey, JSON.stringify(updated));
  }

  function resume(id) {
    const entry = parked.find((p) => p.id === id);
    const updated = parked.filter((p) => p.id !== id);
    setParked(updated);
    localStorage.setItem(storageKey, JSON.stringify(updated));
    return entry?.cart;
  }

  function remove(id) {
    const updated = parked.filter((p) => p.id !== id);
    setParked(updated);
    localStorage.setItem(storageKey, JSON.stringify(updated));
  }

  return { parked, park, resume, remove };
}
