/**
 * Which card a D-pad arrow lands on, from the cards' on-screen boxes. Pure so the
 * grid rules are tested without a layout engine (jsdom has none).
 * Left/right: nearest card whose centre is on that side and whose vertical span
 * overlaps most. Up/down: nearest card on that side within the same column.
 */
export function nextCardIndex(rects, from, dir) {
  const c = (r) => ({ cx: r.x + r.w / 2, cy: r.y + r.h / 2 });
  const a = rects[from]; if (!a) return null;
  const { cx, cy } = c(a);
  let best = null; let bestScore = Infinity;
  rects.forEach((r, i) => {
    if (i === from) return;
    const p = c(r);
    const horizontal = dir === 'left' || dir === 'right';
    const ahead = { left: p.cx < cx - 1, right: p.cx > cx + 1, up: p.cy < cy - 1, down: p.cy > cy + 1 }[dir];
    if (!ahead) return;
    if (!horizontal && Math.abs(p.cx - cx) > a.w / 2) return; // same column only
    const along = horizontal ? Math.abs(p.cx - cx) : Math.abs(p.cy - cy);
    const across = horizontal ? Math.abs(p.cy - cy) : Math.abs(p.cx - cx);
    const score = along + across * 2;
    if (score < bestScore) { bestScore = score; best = i; }
  });
  return best;
}
