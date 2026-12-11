// client/src/pages/owner/spotmap/SpotGrid.jsx
// E7 restructure: spot-only grid with Add spot + Parked action bar.
// No Spot/Counter toggle. No TAKEAWAY/TOKENS lane.
//
// ui-ux-pro-max guidance:
//   - Touch targets min 44px
//   - Spot tiles 84px+ with 7px colour-coded top border
//   - Inline SVG only — no emoji
//   - Add-spot: dashed outline; Parked: solid slate border with badge
//   - Colour key strip: compact, readable
//   - AC/Non-AC section dividers: only when BOTH groups are non-empty

import { useRef, useEffect } from 'react';
import { statusColor, elapsedLabel, isOverdue, spotTileView, assistanceView } from './useSpotMapData.js';
import { PlusIcon } from './spotIcons.jsx';

/**
 * #308: a waiter / assistance call, shown ON TOP of whatever status the tile
 * already has — a table can be Making and calling at the same time, so this
 * never replaces the status line, it sits beside it.
 *
 * Violet: the status palette owns green / amber / blue / grey / orange, and a
 * call must not read as any of them. `animate-pulse` is motion-safe so a
 * reduce-motion setting gets a still badge rather than nothing.
 */
function AssistBadge({ assistance, tableNumber, large }) {
  if (!assistance) return null;
  const spoken = assistance.type === 'assistance' ? 'assistance requested' : 'waiter called';
  return (
    <span
      aria-label={`Table ${tableNumber}: ${spoken}`}
      className={`pointer-events-none absolute left-1 top-1 z-10 inline-flex items-center gap-1 rounded-full bg-violet-600 px-1.5 py-0.5 font-black leading-none text-white shadow-[0_2px_8px_-2px_rgba(124,58,237,0.7)] motion-safe:animate-pulse ${
        large ? 'text-[10px]' : 'text-[9px]'
      }`}
    >
      <svg className="h-2.5 w-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
        <path d="M5 11a7 7 0 0 0 14 0" />
        <path d="M12 18v3" />
      </svg>
      {assistance.label}
    </span>
  );
}

function ParkedBadge({ count }) {
  if (!count) return null;
  return (
    <span className="ml-1.5 inline-flex items-center justify-center min-w-[20px] h-5 px-1 rounded-full bg-amber-400 text-gray-900 text-[11px] font-black leading-none">
      {count}
    </span>
  );
}

/** Thin orange-tinted section divider with a snowflake/wind SVG for AC, dash for Non-AC */
function ZoneDivider({ label, isAc }) {
  return (
    <div className="flex items-center gap-2 mb-2 mt-1" role="heading" aria-level={3}>
      {/* Icon */}
      <span className="flex-shrink-0">
        {isAc ? (
          /* Snowflake — universal AC symbol */
          <svg className="w-3.5 h-3.5 text-sky-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="12" y1="2" x2="12" y2="22" />
            <line x1="2" y1="12" x2="22" y2="12" />
            <line x1="5" y1="5" x2="19" y2="19" />
            <line x1="19" y1="5" x2="5" y2="19" />
            <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
          </svg>
        ) : (
          /* Sun / warmth mark for Non-AC */
          <svg className="w-3.5 h-3.5 text-orange-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="4" />
            <line x1="12" y1="2" x2="12" y2="5" />
            <line x1="12" y1="19" x2="12" y2="22" />
            <line x1="2" y1="12" x2="5" y2="12" />
            <line x1="19" y1="12" x2="22" y2="12" />
            <line x1="4.93" y1="4.93" x2="7.05" y2="7.05" />
            <line x1="16.95" y1="16.95" x2="19.07" y2="19.07" />
            <line x1="19.07" y1="4.93" x2="16.95" y2="7.05" />
            <line x1="7.05" y1="16.95" x2="4.93" y2="19.07" />
          </svg>
        )}
      </span>
      {/* Label */}
      <span
        className="text-[11px] font-black tracking-widest uppercase"
        style={{ color: isAc ? '#0284c7' : '#ea580c' }}
      >
        {label}
      </span>
      {/* Rule line */}
      <span
        className="flex-1 h-px"
        style={{ background: isAc ? '#bae6fd' : '#fed7aa' }}
      />
    </div>
  );
}

/**
 * Split the tiles into labelled sections.
 *
 * Two spot maps in one function, because an outlet with three named halls and one
 * with a plain AC/Non-AC split want different headings:
 *
 *   areaSections OFF (every outlet today) — the original behaviour, byte for byte.
 *     Two buckets keyed off the `isAc` boolean, AC always first. Dividers appear
 *     only when BOTH are non-empty, so a single-zone floor stays flat.
 *
 *   areaSections ON — one section per `Table.floorOrWing`, ordered by the lowest
 *     spot number in each, so the headings run in the same order as the numbering
 *     on the floor (Non-AC 1-20, AC-1 21-40, AC-2 41-60, Takeaway 61-70). A spot
 *     with NO area falls back to its AC/Non-AC bucket rather than vanishing, and
 *     merges with a hall literally named "AC"/"Non-AC" instead of sitting in a
 *     near-duplicate section beside it.
 *
 * Ordering is deliberately NOT shared between the two. Sorting the OFF path by
 * spot number would silently reorder every live spot map — Sip & Kush numbers a
 * Non-AC counter 0, so its AC hall would stop leading the page.
 *
 * `isAc` still drives each divider's snowflake/sun treatment in both paths: it is
 * the pricing zone, whatever the hall is called.
 */
export function zoneSections(tables, { areaSections = false } = {}) {
  const groups = new Map(); // label -> { label, isAc, tiles, lowest }

  for (const t of tables) {
    const named = areaSections && typeof t.floorOrWing === 'string' ? t.floorOrWing.trim() : '';
    const label = named || (t.isAc === true ? 'AC' : 'Non-AC');
    const num = Number(t.tableNumber);
    const g = groups.get(label);
    if (g) {
      g.tiles.push(t);
      if (Number.isFinite(num) && num < g.lowest) g.lowest = num;
      // A hall is AC if any spot in it is — mixed halls are a data error, not a crash.
      g.isAc = g.isAc || t.isAc === true;
    } else {
      groups.set(label, {
        label,
        isAc: t.isAc === true,
        tiles: [t],
        lowest: Number.isFinite(num) ? num : Number.MAX_SAFE_INTEGER,
      });
    }
  }

  const out = [...groups.values()];
  if (areaSections) out.sort((a, b) => a.lowest - b.lowest);
  else out.sort((a, b) => Number(b.isAc) - Number(a.isAc)); // AC first, as before
  return out;
}

/**
 * What the big number on a tile should read.
 *
 * Normally the spot number, because that is what staff shout across a floor.
 * But a spot given a SHORT name of its own — Jalaram's takeaway row is P1..P10 —
 * is known by that name, and printing 61 next to a ticket that says P1 is how an
 * order goes to the wrong place.
 *
 * Two guards, and both matter. The flag, because 119 spots across 30 outlets
 * already carry a label and most were never meant for the tile. The length,
 * because a tile is one line of 22px type: "P1" fits, "Counter Pickup" and
 * "Rooftop 3" do not, and Jalaram's own counter is labelled the former.
 */
const MAX_TILE_LABEL = 4;
export function tileLabel(t, shortLabels) {
  const label = typeof t?.label === 'string' ? t.label.trim() : '';
  if (!shortLabels || !label) return t?.tableNumber;
  if (label.length > MAX_TILE_LABEL) return t?.tableNumber;
  if (label === String(t?.tableNumber)) return t?.tableNumber;
  return label;
}

/**
 * Renders a grid of spot tiles.
 * When highlightTableNumber matches a tile's tableNumber the tile receives a
 * blue ring + a brief pulse (motion-safe only) and is scrolled into view.
 */
function SpotTileGrid({ tiles, onTapSpot, onDeleteSpot, highlightTableNumber, now = Date.now(), limitMin = 30, bufferMin = 5, editMode = false, shortLabels = false, largeTiles = false }) {
  // Ref points to the highlighted tile's button so we can scroll to it.
  const highlightRef = useRef(null);

  useEffect(() => {
    if (highlightRef.current) {
      highlightRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightTableNumber]);

  /** Premium mobile tile (below md). Simplest free spot (number + status dot + label);
      active spots keep ₹ + overdue timer. Delete-X shows only in editMode. */
  const renderMobileTile = (t) => {
    const { occupied, overdue, startedAt, color, assistance } = spotTileView(t, { now, limitMin, bufferMin });
    return (
      <div key={t.tableId} className="relative">
        <AssistBadge assistance={assistance} tableNumber={t.tableNumber} large={largeTiles} />
        <button
          onClick={() => onTapSpot(t)}
          className={`w-full text-left rounded-2xl bg-white shadow-[0_1px_2px_rgba(12,10,9,0.05),0_10px_22px_-16px_rgba(12,10,9,0.35)] transition active:scale-[0.98] motion-reduce:active:scale-100 cursor-pointer ${largeTiles ? 'p-3.5 min-h-[96px]' : 'p-3 min-h-[76px]'}`}
          style={occupied ? { background: 'linear-gradient(180deg,#fffdf8,#ffffff)' } : undefined}
        >
          <span
            className="absolute top-3 right-3 h-2 w-2 rounded-full"
            style={{ background: color.dot, boxShadow: `0 0 0 3px ${color.dot}22` }}
            aria-hidden="true"
          />
          <div className={`mt-0.5 font-extrabold leading-none tracking-tight tabular-nums text-gray-900 ${largeTiles ? 'text-[28px]' : 'text-[22px]'}`}>{tileLabel(t, shortLabels)}</div>
          <div className={`mt-1.5 font-extrabold uppercase tracking-wider ${largeTiles ? 'text-[11px]' : 'text-[9px]'}`} style={{ color: color.text }}>{color.label}</div>
          {occupied && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {t.runningTotal != null && (
                <span className={`font-extrabold tabular-nums tracking-tight text-gray-900 ${largeTiles ? 'text-[14px]' : 'text-[12px]'}`}>&#8377;{Math.round(Number(t.runningTotal) || 0)}</span>
              )}
              {startedAt && (
                <span className={`rounded-md px-1.5 py-0.5 font-bold leading-none ${largeTiles ? 'text-[10px]' : 'text-[8px]'} ${overdue ? 'bg-red-600 text-white shadow-[0_3px_8px_-3px_rgba(220,38,38,0.6)]' : 'bg-gray-100 text-gray-500'}`}>
                  {elapsedLabel(startedAt, now)}
                </span>
              )}
            </div>
          )}
        </button>
        {!occupied && editMode && onDeleteSpot && (
          <button
            onClick={(e) => { e.stopPropagation(); onDeleteSpot(t); }}
            aria-label={`Delete spot ${t.tableNumber}`}
            className="absolute -top-1.5 -right-1.5 z-20 flex h-7 w-7 items-center justify-center rounded-full bg-white text-red-500 shadow-[0_2px_8px_rgba(220,38,38,0.35)] ring-1 ring-red-100"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Desktop / tablet (md+) */}
      <div className={`hidden md:grid gap-2.5 ${largeTiles ? 'grid-cols-5' : 'grid-cols-6'}`}>
      {tiles.map((t) => {
        const c = statusColor(t.status);
        const occupied = t.status && t.status !== 'free';
        const startedAt = occupied && t.sessionStartedAt ? new Date(t.sessionStartedAt).getTime() : null;
        const overdue = startedAt ? isOverdue(startedAt, now, t.prepMinutes, limitMin, bufferMin) : false;
        const isHighlighted =
          highlightTableNumber != null &&
          String(t.tableNumber) === String(highlightTableNumber);
        return (
          <div key={t.tableId} className="relative">
            <AssistBadge assistance={assistanceView(t)} tableNumber={t.tableNumber} large={largeTiles} />
            <button
              ref={isHighlighted ? highlightRef : null}
              onClick={() => onTapSpot(t)}
              className={`w-full text-left rounded-xl bg-white border-2 cursor-pointer transition-opacity active:opacity-80${c.dashed ? ' border-dashed' : ''} ${largeTiles ? 'p-3.5 min-h-[104px]' : 'p-3 min-h-[84px]'}${
                isHighlighted
                  ? ' ring-2 ring-blue-500 ring-offset-2 motion-safe:animate-pulse'
                  : overdue
                    ? ' snake-border'
                    : ''
              }`}
              style={{
                borderColor: c.dashed ? c.border : '#e5e7eb',
                borderTopWidth: 7,
                borderTopColor: c.border,
                background: c.tint,
              }}
            >
              <div className="flex items-center gap-1.5">
                <span className={`font-black text-gray-900 leading-none ${largeTiles ? 'text-[27px]' : 'text-[22px]'}`}>{tileLabel(t, shortLabels)}</span>
                <span
                  className={`font-black px-1.5 py-0.5 rounded leading-none ${largeTiles ? 'text-[10px]' : 'text-[9px]'} ${
                    t.isAc ? 'bg-sky-100 text-sky-700' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {t.isAc ? 'AC' : 'NON-AC'}
                </span>
              </div>
              <div className={`font-bold mt-0.5 ${largeTiles ? 'text-sm' : 'text-xs'}`} style={{ color: c.text }}>{c.label.toUpperCase()}</div>
              {occupied && t.runningTotal != null && (
                <div className="text-xs text-gray-600 mt-0.5">&#8377;{Math.round(Number(t.runningTotal) || 0)}</div>
              )}
              {occupied && t.customerName && (
                <div className="text-[11px] text-gray-400 truncate">{t.customerName}</div>
              )}
            </button>
            {/* Elapsed timer — occupied spots. Red + blink once past the allowed time. */}
            {occupied && startedAt && (
              <span
                className={`pointer-events-none absolute bottom-1 right-1 z-10 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none shadow-sm ${
                  overdue ? 'bg-red-600 text-white' : 'bg-white/90 text-gray-500 border border-gray-200'
                }`}
              >
                {elapsedLabel(startedAt, now)}
              </span>
            )}
            {/* Delete — only for free spots (occupied spots must be settled first) */}
            {!occupied && onDeleteSpot && (
              <button
                onClick={(e) => { e.stopPropagation(); onDeleteSpot(t); }}
                aria-label={`Delete spot ${t.tableNumber}`}
                title="Delete spot"
                className="absolute top-1 right-1 w-6 h-6 rounded-full bg-white/95 border border-slate-200 text-slate-400 hover:text-red-600 hover:border-red-300 flex items-center justify-center shadow-sm transition-colors"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
        );
      })}
      </div>
      {/* Mobile (below md) — premium tile branch */}
      <div className={`grid gap-2 md:hidden ${largeTiles ? 'grid-cols-3' : 'grid-cols-4'}`}>
        {tiles.map((t) => renderMobileTile(t))}
      </div>
    </>
  );
}

/**
 * Props:
 *   tables               TableRow[]
 *   parkedCount          number
 *   onTapSpot            (table) => void
 *   onAddSpot            () => void
 *   onOpenParked         () => void
 *   onDeleteSpot         (table) => void  (optional)
 *   highlightTableNumber string|number|null — when set, the matching tile gets a
 *                        blue ring + pulse and is scrolled into view
 */
export default function SpotGrid({ tables, parkedCount = 0, onTapSpot, onAddSpot, onOpenParked, onDeleteSpot, fullscreen = false, highlightTableNumber = null, now = Date.now(), limitMin = 30, bufferMin = 5, editMode = false, canAddSpot = true, areaSections = false, shortLabels = false, largeTiles = false }) {
  const sections = zoneSections(tables, { areaSections });
  // One section is no section — a floor with a single hall reads better flat, and
  // this is what keeps the AC/Non-AC path's "only when BOTH are non-empty" rule.
  const showSections = sections.length > 1;

  return (
    <div>
      {/* Colour key + Lucky-bill counter moved up to the SpotMapPage filter-chip row
          (the coloured chips now carry the legend) — no separate KEY strip here. */}

      {/* Spot tiles — E9: 3 cols on narrow, 4 on sm, 6 on md+ (ui-ux-pro-max §5)
          When both AC and Non-AC spots exist, split into labelled sections.
          When only one zone is present, render flat (no dividers). */}
      <div className="mb-3">
        {showSections ? (
          sections.map((s, i) => (
            <div key={s.label} className={i < sections.length - 1 ? 'mb-3' : undefined}>
              <ZoneDivider label={s.label} isAc={s.isAc} />
              <SpotTileGrid tiles={s.tiles} onTapSpot={onTapSpot} onDeleteSpot={onDeleteSpot} highlightTableNumber={highlightTableNumber} now={now} limitMin={limitMin} bufferMin={bufferMin} editMode={editMode} shortLabels={shortLabels} largeTiles={largeTiles} />
            </div>
          ))
        ) : (
          <SpotTileGrid tiles={tables} onTapSpot={onTapSpot} onDeleteSpot={onDeleteSpot} highlightTableNumber={highlightTableNumber} now={now} limitMin={limitMin} bufferMin={bufferMin} editMode={editMode} shortLabels={shortLabels} largeTiles={largeTiles} />
        )}
      </div>

      {/* Action bar */}
      <div className="flex gap-2.5">
        {/* Creating a table is owner/manager only (POST /tables), but the spot map
            is also visible to supervisor and cashier. Showing them a button that
            can only 403 is what made this look broken (#20). */}
        {canAddSpot && (
          <button
            onClick={onAddSpot}
            aria-label="Add spot"
            className="flex-1 flex items-center justify-center gap-2 border-2 border-dashed border-slate-300 rounded-xl py-3 text-sm font-extrabold text-slate-600 bg-white hover:bg-slate-50 transition-colors cursor-pointer min-h-[44px]"
          >
            <PlusIcon className="w-4 h-4" />
            Add spot
          </button>
        )}
        <button
          onClick={onOpenParked}
          aria-label="Parked"
          className="flex items-center justify-center gap-1.5 border-2 border-slate-200 rounded-xl px-4 py-3 text-sm font-extrabold text-slate-700 bg-white hover:bg-slate-50 transition-colors cursor-pointer min-h-[44px]"
        >
          Parked
          <ParkedBadge count={parkedCount} />
        </button>
      </div>
    </div>
  );
}
