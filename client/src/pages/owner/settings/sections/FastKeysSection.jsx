/**
 * FastKeysSection — fetches menu items then renders FastKeysSettings.
 *
 * Restores the keyboard-shortcuts feature that was broken by the settings
 * redesign (settingsCategories.jsx was passing menuItems={[]} inline).
 *
 * Props: { save, restaurant }
 *   save(patchBody) — PATCH /restaurants/me with patchBody, then refetch + notify.
 */
import { useState, useEffect } from 'react';
import axios from '../../../../api/axiosInstance.js';
import FastKeysSettings from '../../../../components/owner/FastKeysSettings.jsx';

export default function FastKeysSection({ save, restaurant }) {
  const restaurantId = restaurant?._id;
  const [menuItems, setMenuItems] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/menu/items`)
      .then((res) =>
        setMenuItems(
          Array.isArray(res.data)
            ? res.data
            : (res.data?.menuItems ?? res.data?.items ?? []),
        ),
      )
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [restaurantId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) {
    return <p className="text-sm text-slate-400">Loading menu items...</p>;
  }

  return (
    <FastKeysSettings
      settings={restaurant?.settings}
      menuItems={menuItems}
      onSave={({ fastKeys }) => save({ settings: { fastKeys } })}
    />
  );
}
