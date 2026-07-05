import { deltaPct } from './delta.js';

/** ▲12% (green) / ▼3% (red) / — (neutral). Colour is always paired with a glyph + sr-only word. */
export default function DeltaChip({ current, previous }) {
  const { pct, dir } = deltaPct(current, previous);
  if (pct == null) return <span className="text-[11px] font-bold tabular-nums text-gray-400">—</span>;
  const cls = dir === 'up' ? 'text-emerald-600' : dir === 'down' ? 'text-red-600' : 'text-gray-500';
  const glyph = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '■';
  return (
    <span className={`text-[11px] font-bold tabular-nums ${cls}`}>
      <span aria-hidden="true">{glyph}</span> <span className="sr-only">{dir === 'up' ? 'up' : dir === 'down' ? 'down' : 'flat'} </span>{Math.abs(pct)}%
    </span>
  );
}
