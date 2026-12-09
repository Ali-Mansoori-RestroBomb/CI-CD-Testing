/**
 * useKioskMenu — fetches + groups the public menu for the kiosk flow.
 *
 * Reuses the same public menu endpoint the QR-scan flow already calls
 * (`getPublicMenu` in ../api.js -> GET /public/restaurants/:restaurantId/menu).
 * Groups items by `category` (preserving first-seen order) and drops any
 * item the server marks unorderable — either explicitly unavailable
 * (`isAvailable === false`) or not available right now due to a service-slot /
 * shift window or an expired limited-time offer (`availableNow === false`).
 * This mirrors what the attended PWA blocks (CustomerSessionLayout /
 * MenuItemCard) so an unattended kiosk can't order a breakfast-only dish at
 * dinner.
 *
 * Does NOT re-implement zone pricing — kiosk shows base/variant prices as
 * returned by the menu endpoint, resolved via the counter token context.
 */
import { useEffect, useState } from 'react';
import { getPublicMenu } from '../api.js';

function groupByCategory(items) {
  const categories = [];
  const itemsByCategory = {};
  for (const item of items || []) {
    if (item.isAvailable === false || item.availableNow === false) continue;
    const category = item.category || 'Other';
    if (!itemsByCategory[category]) {
      itemsByCategory[category] = [];
      categories.push(category);
    }
    itemsByCategory[category].push(item);
  }
  return { categories, itemsByCategory };
}

export function useKioskMenu(restaurantId, tableToken) {
  const [categories, setCategories] = useState([]);
  const [itemsByCategory, setItemsByCategory] = useState({});
  // The outlet's GST %, carried on the same menu payload. The kiosk has to quote a
  // tax-inclusive total because that is what the server now bills the order at.
  const [gstRatePercent, setGstRatePercent] = useState(0);
  // Preset charges the server adds by itself (kioskPresetCharges) — quoted on the cart.
  const [autoCharges, setAutoCharges] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!restaurantId) {
      setCategories([]);
      setItemsByCategory({});
      setGstRatePercent(0);
      setAutoCharges([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    getPublicMenu(restaurantId)
      .then((data) => {
        if (cancelled) return;
        const grouped = groupByCategory(data?.items);
        setCategories(grouped.categories);
        setItemsByCategory(grouped.itemsByCategory);
        setGstRatePercent(Number(data?.gstRatePercent) || 0);
        setAutoCharges(Array.isArray(data?.autoCharges) ? data.autoCharges : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err);
        setCategories([]);
        setItemsByCategory({});
        setGstRatePercent(0);
      setAutoCharges([]);
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // tableToken isn't used in the fetch itself (kiosk pricing comes from the
    // counter token context, not zone resolution here) but is accepted per
    // the hook's interface for future use / call-site symmetry.
  }, [restaurantId, tableToken]);

  return { categories, itemsByCategory, gstRatePercent, autoCharges, loading, error };
}
