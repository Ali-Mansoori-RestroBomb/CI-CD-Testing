/**
 * useKioskCart — cart state for the kiosk self-service flow.
 *
 * Pure React hook (no API calls). Lines are keyed by a stable lineId derived
 * from itemId + variantKey + sorted add-on ids, so re-adding the same
 * item/variant/add-on combo merges quantities instead of duplicating a line.
 */
import { useCallback, useMemo, useState } from 'react';

function buildLineId(item, variantKey, addOns) {
  const addOnIds = (addOns || []).map((a) => a.id).sort().join(',');
  return `${item._id}|${variantKey || ''}|${addOnIds}`;
}

function unitPrice(item, variantKey, addOns) {
  let base = item.price;
  if (variantKey) {
    const variant = (item.priceVariants || []).find((v) => v.key === variantKey);
    if (variant) base = variant.price;
  }
  const addOnTotal = (addOns || []).reduce((sum, a) => sum + (a.priceAdjust || 0), 0);
  return base + addOnTotal;
}

export function useKioskCart() {
  const [items, setItems] = useState([]);

  const add = useCallback((item, opts = {}) => {
    const { variantKey = null, variantLabel = null, addOns = [], qty = 1 } = opts;
    const lineId = buildLineId(item, variantKey, addOns);
    const price = unitPrice(item, variantKey, addOns);

    setItems((prev) => {
      const existing = prev.find((line) => line.lineId === lineId);
      if (existing) {
        return prev.map((line) =>
          line.lineId === lineId ? { ...line, qty: line.qty + qty } : line
        );
      }
      return [
        ...prev,
        {
          lineId,
          itemId: item._id,
          name: item.name,
          variantKey,
          variantLabel,
          addOns,
          price,
          qty,
        },
      ];
    });
  }, []);

  const setQty = useCallback((lineId, qty) => {
    setItems((prev) =>
      qty <= 0
        ? prev.filter((line) => line.lineId !== lineId)
        : prev.map((line) => (line.lineId === lineId ? { ...line, qty } : line))
    );
  }, []);

  const remove = useCallback((lineId) => {
    setItems((prev) => prev.filter((line) => line.lineId !== lineId));
  }, []);

  const setNote = useCallback((lineId, note) => {
    setItems((prev) => prev.map((line) => (line.lineId === lineId ? { ...line, instructions: note } : line)));
  }, []);

  const clear = useCallback(() => {
    setItems([]);
  }, []);

  const count = useMemo(() => items.reduce((sum, line) => sum + line.qty, 0), [items]);
  const total = useMemo(
    () => items.reduce((sum, line) => sum + line.price * line.qty, 0),
    [items]
  );

  return { items, add, setQty, remove, setNote, clear, count, total };
}
