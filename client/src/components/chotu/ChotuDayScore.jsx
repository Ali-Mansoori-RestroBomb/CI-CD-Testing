// client/src/components/chotu/ChotuDayScore.jsx
// Today's 1-5, and the two reasons behind it (B2.1 → B7.1).
//
// Chotu scores the day himself; the person can answer with their own number. Both
// are shown, because a day Chotu called a 4 and the owner called a 2 is the most
// interesting thing on the page — and the gap is the point, not an error.

/** Filled circles up to `value`, hollow after it. No emoji anywhere in Chotu. */
function Circles({ value, tone }) {
  return (
    <span className="inline-flex gap-1" role="img" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          className={`h-3 w-3 rounded-full border ${n <= value ? tone : 'border-gray-300 bg-transparent'}`}
        />
      ))}
    </span>
  );
}

export default function ChotuDayScore({ day }) {
  if (!day || (day.score == null && day.myReply == null)) {
    return (
      <p className="text-sm text-gray-500">
        Aaj ka din abhi chal raha hai — raat ko score karunga.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {day.score != null && (
        <div className="flex items-center gap-3">
          <span className="w-24 shrink-0 text-xs font-medium text-gray-500">Chotu ka score</span>
          <Circles value={day.score} tone="border-gray-900 bg-gray-900" />
        </div>
      )}
      {day.myReply?.value != null && (
        <div className="flex items-center gap-3">
          <span className="w-24 shrink-0 text-xs font-medium text-gray-500">Aapka jawab</span>
          <Circles value={day.myReply.value} tone="border-amber-500 bg-amber-500" />
        </div>
      )}
      {/* The marker is CSS, not words: keeping the dash out of the text node means a
          reason reads as one phrase to a screen reader and to a test. */}
      {!!day.reasons?.length && (
        <ul className="mt-1 list-inside list-disc space-y-0.5 marker:text-gray-400">
          {day.reasons.map((r) => (
            <li key={r.key} className="text-sm text-gray-700">{r.text}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
