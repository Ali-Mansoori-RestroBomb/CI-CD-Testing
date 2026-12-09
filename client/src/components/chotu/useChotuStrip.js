// B8.1 (#217) — one screen's strip and its marks.
//
// One fetch per screen. The hook is the whole of the client's knowledge about
// strips: a page that wants marks as well as a strip calls this directly and
// passes `marks` down to its rows.
//
// Silent by design. A store without `flags.chotuNotes` never calls the API, and
// a call that fails leaves the strip empty rather than putting an error banner
// over somebody's inventory table — Chotu having nothing to say is the normal
// state, and it must look exactly like Chotu being unreachable.
import { useCallback, useEffect, useState } from 'react';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { fetchStrip, markNoteRead } from '../../api/chotu.js';

const EMPTY = { note: null, more: 0, marks: [] };

export function useChotuStrip(screen) {
  const restaurant = useRestaurant();
  const restaurantId = restaurant?._id;
  const on = restaurant?.flags?.chotuNotes === true;
  const [data, setData] = useState(EMPTY);

  const load = useCallback(() => {
    if (!on || !restaurantId || !screen) return undefined;
    let alive = true;
    fetchStrip(restaurantId, screen)
      .then((d) => { if (alive) setData({ note: d.note ?? null, more: d.more ?? 0, marks: d.marks || [] }); })
      .catch(() => { if (alive) setData(EMPTY); });
    return () => { alive = false; };
  }, [on, restaurantId, screen]);

  useEffect(() => load(), [load]);

  /**
   * Reading the strip's note is the only thing the strip may change, and it is
   * the person's own act — the note is NOT read just because the screen was
   * opened. The next note on this screen, if any, takes its place.
   */
  const dismiss = useCallback(async () => {
    const id = data.note?.id;
    if (!id || !restaurantId) return;
    setData((d) => ({ ...d, note: null, more: Math.max(0, d.more - 1) }));
    try {
      await markNoteRead(restaurantId, id);
    } finally {
      load();
    }
  }, [data.note?.id, restaurantId, load]);

  /**
   * The note marking one row, or undefined. A row with no note renders no mark
   * at all, which is the answer for almost every row on almost every day.
   */
  const markFor = useCallback(
    (refType, refId) => data.marks.find((m) => m.refType === refType && String(m.refId) === String(refId))?.note,
    [data.marks],
  );

  return { ...data, markFor, dismiss, reload: load };
}

export default useChotuStrip;
