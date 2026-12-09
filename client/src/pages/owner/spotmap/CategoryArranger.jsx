import { useRef, useState } from 'react';
import { moveInList } from '../../../utils/categoryOrder.js';

/**
 * Drag-to-arrange list for the POS category rail (#12).
 *
 * Pointer events rather than HTML5 drag-and-drop, because HTML5 DnD does not
 * fire on touch and this rail is used on tablets. No drag library is installed
 * and this is ~one screen of code, so adding a dependency was not worth it.
 *
 * Shown only in an explicit "Arrange" mode, never during normal service. The rail
 * scrolls vertically and a drag is also vertical, so on touch the two gestures
 * are indistinguishable — always-on dragging would reorder the menu every time a
 * cashier tried to scroll it mid-rush.
 */
export default function CategoryArranger({ categories, colourFor, onCancel, onSave }) {
  const [list, setList] = useState(() => [...categories]);
  const [dragIdx, setDragIdx] = useState(null);
  const [saving, setSaving] = useState(false);
  const rowsRef = useRef([]);

  /** Which row the pointer is currently over, by measured row bounds. */
  const indexAtY = (y) => {
    const rows = rowsRef.current.filter(Boolean);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect();
      if (y < r.bottom) return i;
    }
    return rows.length - 1;
  };

  const onPointerDown = (idx) => (e) => {
    // Ignore secondary buttons; let the browser keep normal click behaviour.
    if (e.button != null && e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragIdx(idx);
  };

  const onPointerMove = (e) => {
    if (dragIdx == null) return;
    e.preventDefault();
    const over = indexAtY(e.clientY);
    if (over !== dragIdx && over >= 0) {
      setList((prev) => moveInList(prev, dragIdx, over));
      setDragIdx(over);
    }
  };

  const endDrag = (e) => {
    if (dragIdx == null) return;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    setDragIdx(null);
  };

  const save = async () => {
    setSaving(true);
    try {
      await onSave(list);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-testid="category-arranger">
      <div className="flex items-center gap-2 px-3 pb-2">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="flex-1 rounded-lg bg-blue-600 px-2 py-1.5 text-[12px] font-bold text-white disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Done'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-[12px] font-bold text-slate-600 disabled:opacity-50"
        >
          Cancel
        </button>
      </div>

      <ul role="list" aria-label="Arrange categories" className="select-none">
        {list.map((c, i) => (
          <li
            key={c}
            ref={(el) => { rowsRef.current[i] = el; }}
            data-testid="arrange-row"
            aria-label={c}
            onPointerDown={onPointerDown(i)}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            className={`flex items-center gap-2 px-3 cursor-grab touch-none ${
              dragIdx === i ? 'bg-blue-50 shadow-sm cursor-grabbing' : 'bg-white'
            }`}
            style={{ minHeight: 44 }}
          >
            {/* Grip — inline SVG, six dots */}
            <svg className="w-3.5 h-3.5 shrink-0 text-slate-400" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <circle cx="7" cy="5" r="1.4" /><circle cx="13" cy="5" r="1.4" />
              <circle cx="7" cy="10" r="1.4" /><circle cx="13" cy="10" r="1.4" />
              <circle cx="7" cy="15" r="1.4" /><circle cx="13" cy="15" r="1.4" />
            </svg>
            <span
              className="w-2.5 h-2.5 rounded-[3px] shrink-0"
              style={{ backgroundColor: colourFor?.(c) }}
              aria-hidden="true"
            />
            <span className="text-[13px] font-semibold text-slate-700 truncate">{c}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
