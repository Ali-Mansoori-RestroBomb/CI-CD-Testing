// client/src/components/chotu/ChotuGoalRing.jsx
// One owner goal as a ring (B7.3 → B7.1). Owner-only: /today blanks `goals` for
// anyone else, so this never renders for a manager.
import { shortDay } from './dayKey.js';

const SIZE = 56;
const STROKE = 6;
const R = (SIZE - STROKE) / 2;
const C = 2 * Math.PI * R;

export default function ChotuGoalRing({ goal }) {
  const pct = Number(goal?.progress?.percent);
  // An unmeasurable goal draws an empty ring rather than a wrong one.
  const done = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
  const onTrack = goal?.progress?.onTrack !== false;

  return (
    <div className="flex items-center gap-3">
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true" className="shrink-0">
        <circle cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" stroke="currentColor" strokeWidth={STROKE} className="text-gray-200" />
        <circle
          cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" strokeWidth={STROKE} strokeLinecap="round"
          stroke="currentColor"
          className={onTrack ? 'text-emerald-500' : 'text-amber-500'}
          strokeDasharray={C}
          strokeDashoffset={C * (1 - done / 100)}
          transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
        />
        <text x="50%" y="54%" textAnchor="middle" className="fill-gray-900 text-[11px] font-semibold">
          {Math.round(done)}%
        </text>
      </svg>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-gray-900">{goal.title}</p>
        <p className="text-xs text-gray-500">
          {goal.progress?.label || `${goal.type}`}
          {goal.endDay ? ` · ${shortDay(goal.endDay)} tak` : ''}
        </p>
      </div>
    </div>
  );
}
