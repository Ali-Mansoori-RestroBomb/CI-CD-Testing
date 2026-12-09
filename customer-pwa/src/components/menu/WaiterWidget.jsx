import { useState, useEffect, useRef } from 'react';
import BombIcon from './BombIcon.jsx';
import { useDraggable } from './useDraggable.js';

/** Format time for message timestamp (e.g. 23:05) */
function formatMessageTime() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Bomb as chat icon; nudge as message bubble (avatar + bubble with left tail).
 * Collapsed = bomb only (no circle). Expanded = bomb left, message bubble right with blast-pop on first load.
 */
export default function WaiterWidget({ nudge, onDismiss, onSilence, onQuickAction }) {
  const [expanded, setExpanded] = useState(false);
  const dragDidOccurRef = useRef(false);
  const blastPlayedRef = useRef(false);
  const { style, dragHandlers } = useDraggable(dragDidOccurRef);

  useEffect(() => {
    if (nudge) {
      setExpanded(true);
      blastPlayedRef.current = false;
    }
  }, [nudge]);

  const shouldBlastPop = expanded && nudge && !blastPlayedRef.current;

  if (!nudge) return null;

  const handleExpandClick = () => {
    if (dragDidOccurRef.current) {
      dragDidOccurRef.current = false;
      return;
    }
    setExpanded(true);
  };

  if (!expanded) {
    return (
      <div
        style={style}
        className="z-30 flex items-center justify-center safe-area-inset-bottom"
      >
        <div
          role="button"
          tabIndex={0}
          onClick={handleExpandClick}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleExpandClick(); } }}
          {...dragHandlers}
          className="flex cursor-grab touch-none items-center justify-center overflow-visible active:cursor-grabbing [filter:drop-shadow(0_2px_8px_rgba(0,0,0,0.12))] hover:[filter:drop-shadow(0_4px_12px_rgba(0,0,0,0.18))]"
          aria-label="A small suggestion from the restaurant"
        >
          <BombIcon className="h-14 w-12 flex-shrink-0 sm:h-[3.5rem] sm:w-12" animated />
        </div>
      </div>
    );
  }

  return (
    <div
      style={style}
      className="z-30 flex items-start gap-0 safe-area-inset-bottom"
    >
      {/* Bomb as avatar (chat icon) – drag handle; aspect 48:56 so sphere is not cropped */}
      <div
        className="flex flex-shrink-0 cursor-grab touch-none overflow-visible active:cursor-grabbing"
        {...dragHandlers}
      >
        <BombIcon className="h-14 w-12 flex-shrink-0 sm:h-[3.5rem] sm:w-12" animated />
      </div>

      {/* Message bubble with left tail (points at bomb) */}
      <div
        className={`relative min-w-0 max-w-[calc(100vw-7rem)] flex-1 ${shouldBlastPop ? 'nudge-blast-pop' : ''}`}
        onAnimationEnd={() => { if (shouldBlastPop) blastPlayedRef.current = true; }}
      >
        {/* Tail: left-pointing triangle */}
        <div
          className="absolute left-0 top-5 h-0 w-0 border-b-[8px] border-r-[10px] border-t-[8px] border-b-transparent border-r-slate-200 border-t-transparent"
          style={{ left: '-8px', filter: 'drop-shadow(-2px 1px 2px rgba(0,0,0,0.06))' }}
          aria-hidden
        />
        <div
          className="absolute left-0 top-5 h-0 w-0 border-b-[7px] border-r-[9px] border-t-[7px] border-b-transparent border-t-transparent border-r-white/95"
          style={{ left: '-7px' }}
          aria-hidden
        />

        <div className="relative rounded-2xl rounded-tl-md bg-white/95 px-4 pt-3 pb-4 shadow-[0_4px_14px_-2px_rgba(0,0,0,0.1),0_2px_6px_-2px_rgba(0,0,0,0.06)] backdrop-blur-sm border border-slate-200/80">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="mb-0.5 text-[11px] font-medium text-slate-600">
                {formatMessageTime()} · From the restaurant
              </p>
              <p className="text-sm font-semibold leading-snug text-slate-900">{nudge.message}</p>
            </div>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setExpanded(false); onDismiss(); }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex-shrink-0 rounded-full p-1.5 text-slate-500 hover:bg-slate-200/80 hover:text-slate-800 transition-colors"
              aria-label="Close"
            >
              <span className="text-sm leading-none">✕</span>
            </button>
          </div>

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => {
                setExpanded(false);
                onQuickAction(nudge.primaryAction);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex-1 rounded-xl bg-primary-600 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-primary-700 hover:shadow transition-shadow"
            >
              {nudge.primaryAction.label}
            </button>
            <button
              type="button"
              onClick={() => {
                setExpanded(false);
                if ((nudge.secondaryAction?.type === 'chat' || nudge.secondaryAction?.type === 'water_order') && typeof onQuickAction === 'function') {
                  onQuickAction(nudge.secondaryAction);
                } else {
                  onDismiss();
                }
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex-1 rounded-xl bg-slate-200 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-300 transition-colors"
            >
              {nudge.secondaryAction.label}
            </button>
          </div>

          <div className="mt-3 text-center">
            <button
              type="button"
              onClick={onSilence}
              onPointerDown={(e) => e.stopPropagation()}
              className="text-xs font-medium text-slate-600 hover:text-slate-800 transition-colors underline underline-offset-2 decoration-slate-400"
            >
              Not now, thanks
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
