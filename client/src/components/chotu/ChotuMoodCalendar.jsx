// client/src/components/chotu/ChotuMoodCalendar.jsx
// The mood calendar (B7.1, #214): one dot per business day.
//
// A ring means Chotu scored that day himself; a filled dot means the person
// answered. After four weeks the pattern is the point — which days you reply on,
// and which days Chotu and you disagree about.
import { fromDayKey } from './dayKey.js';

const SHADE = {
  1: 'bg-red-500',
  2: 'bg-orange-400',
  3: 'bg-amber-300',
  4: 'bg-lime-400',
  5: 'bg-emerald-500',
};

/** Monday-first weekday index for a YYYY-MM-DD business day. */
function weekdayIndex(businessDay) {
  const d = fromDayKey(businessDay);
  return (d.getUTCDay() + 6) % 7;
}

export default function ChotuMoodCalendar({ days = [] }) {
  if (!days.length) {
    return <p className="text-sm text-gray-500">Abhi koi din score nahi hua.</p>;
  }

  // Oldest first so the row reads left to right like a calendar, and pad the first
  // week so every column is the same weekday.
  const ordered = [...days].reverse();
  const pad = weekdayIndex(ordered[0].businessDay);

  return (
    <div>
      <div className="grid grid-cols-7 gap-1.5" role="list">
        {Array.from({ length: pad }, (_, i) => <span key={`pad-${i}`} aria-hidden="true" />)}
        {ordered.map((d) => {
          const replied = d.myReply != null;
          const shade = SHADE[replied ? d.myReply : d.score] || 'bg-gray-200';
          return (
            <span
              key={d.businessDay}
              role="listitem"
              title={`${d.businessDay}${d.score != null ? ` · Chotu ${d.score}` : ''}${replied ? ` · aap ${d.myReply}` : ''}`}
              aria-label={`${d.businessDay}${replied ? `, aapka ${d.myReply}` : d.score != null ? `, Chotu ka ${d.score}` : ''}`}
              className={`h-5 w-5 rounded-full border-2 ${replied ? `${shade} border-transparent` : `border-current bg-transparent ${shade.replace('bg-', 'text-')}`}`}
            />
          );
        })}
      </div>
      <p className="mt-2 text-xs text-gray-500">
        Bhara hua = aapne jawab diya · khali ghera = Chotu ka apna score
      </p>
    </div>
  );
}
