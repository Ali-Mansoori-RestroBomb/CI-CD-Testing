import { useEffect, useState } from 'react';
import { listMarks } from '../../api/hr.js';
import Alert from '../ui/Alert.jsx';
import Badge from '../ui/Badge.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import { IconAttendance } from '../icons/index.jsx';

const VERDICT_LABEL = {
  outside_fence: { text: 'Refused — too far', variant: 'danger' },
  low_accuracy: { text: 'Refused — location too vague', variant: 'danger' },
  no_location: { text: 'No location', variant: 'warning' },
  ok: { text: 'In range', variant: 'neutral' },
};

// 30-day window for the per-person history, same span pattern as
// attendanceMarks.controller.js (inclusive of `to`), well inside its 92-day cap.
const HISTORY_DAYS = 30;

/**
 * What the tablets recorded for one day — the whole detection mechanism the
 * feature has. Neither the GPS fix nor the selfie is tamper-proof, so what
 * actually catches cheating is a person noticing the same face at the same
 * angle day after day; this screen exists to make that noticing possible.
 *
 * The server already returns refused-first, then flagged, then clean
 * (attendanceMarks.controller.js's VERDICT_RANK) — the DAY LIST renders that
 * order as-is rather than re-sorting, so a refused mark never has to be
 * scrolled to. The per-person drill-down re-sorts by time (see PersonHistory):
 * a month of thumbnails in verdict order is not a sequence.
 *
 * Props: { restaurantId, date }  — 'YYYY-MM-DD', the attendance page's own date.
 */
export default function MarksReviewTab({ restaurantId, date }) {
  const [marks, setMarks] = useState(null); // null = loading
  const [error, setError] = useState('');
  const [person, setPerson] = useState(null); // { staffId, name } | null

  useEffect(() => {
    if (!restaurantId || !date) return;
    setMarks(null);
    setError('');
    listMarks(restaurantId, { date })
      .then((d) => setMarks(d.marks ?? []))
      .catch((e) => setError(e?.response?.data?.error || 'Could not load self-marks for this day.'));
  }, [restaurantId, date]);

  if (person) {
    return (
      <PersonHistory
        restaurantId={restaurantId}
        date={date}
        person={person}
        onBack={() => setPerson(null)}
      />
    );
  }

  if (error) return <Alert variant="error">{error}</Alert>;

  if (marks === null) {
    return <p className="text-sm text-gray-500">Loading self-marks…</p>;
  }

  if (marks.length === 0) {
    return (
      <EmptyState
        icon={<IconAttendance />}
        title="No self-marks on this day."
        description="Nothing was recorded from a counter tablet for this date."
      />
    );
  }

  return (
    <ul className="divide-y divide-gray-100">
      {marks.map((m) => (
        <MarkRow key={m.id} mark={m} onSelectPerson={() => setPerson({ staffId: m.staffId, name: m.name })} />
      ))}
    </ul>
  );
}

function MarkRow({ mark: m, onSelectPerson }) {
  const label = VERDICT_LABEL[m.verdict] || VERDICT_LABEL.ok;
  return (
    <li className={`flex items-center gap-4 py-3 ${!m.accepted ? 'bg-danger-50/40' : ''}`}>
      <Selfie url={m.selfieUrl} size="h-14 w-14" />
      <div className="min-w-0 flex-1">
        <button type="button" onClick={onSelectPerson} className="font-medium text-gray-900 hover:underline">
          {m.name || 'Team member'}
        </button>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-gray-500">
          <span>{m.kind === 'in' ? 'In' : 'Out'}</span>
          <span>&middot;</span>
          <span>{new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          {m.distanceMeters != null && (
            <>
              <span>&middot;</span>
              <span>{Math.round(m.distanceMeters)} m away</span>
            </>
          )}
          {/* The accuracy is not decoration — it is the whole reason a mark
              4,000 m away can read "In range". The fence refuses only when
              `distance - accuracy > fenceMeters`, so a device reporting a
              large error margin buys itself that much slack. Without this
              number on the row, an owner cannot tell a poor indoor fix from
              somebody sending a generous accuracy from home, and the review
              screen — the design's ONLY detection mechanism — shows an
              unexplained contradiction instead of evidence. */}
          {m.accuracy != null && (
            <>
              <span>&middot;</span>
              <span title="The device's own reported margin of error. It is subtracted before the fence is applied.">
                &plusmn;{Math.round(m.accuracy)} m accuracy
              </span>
            </>
          )}
        </div>
      </div>
      <Badge variant={label.variant} className="shrink-0">{label.text}</Badge>
    </li>
  );
}

/** One person's marks over the trailing HISTORY_DAYS window — the repeated
 *  photo (or a distance that never changes) is what a single day's row can't
 *  show, and this is the whole point of the drill-down. */
function PersonHistory({ restaurantId, date, person, onBack }) {
  const [history, setHistory] = useState(null); // null = loading
  const [error, setError] = useState('');

  useEffect(() => {
    if (!restaurantId || !person || !date) return;
    setHistory(null);
    setError('');
    const to = date;
    const from = new Date(new Date(`${date}T00:00:00Z`).getTime() - (HISTORY_DAYS - 1) * 86_400_000)
      .toISOString().slice(0, 10);
    listMarks(restaurantId, { staffId: person.staffId, from, to })
      // Re-sorted by TIME, newest first. The endpoint sorts refused-first
      // (attendanceMarks.controller.js's VERDICT_RANK), which is right for
      // the day list — a refused mark must never need scrolling to — but
      // wrong for a month of thumbnails, which exist to make "the same face
      // at the same angle for thirty days" visible. Out of date order, a
      // sequence is not a sequence. A copy, so the array the endpoint
      // returned is not mutated under the day list.
      .then((d) => setHistory([...(d.marks ?? [])].sort((a, b) => new Date(b.at) - new Date(a.at))))
      .catch((e) => setError(e?.response?.data?.error || 'Could not load this person’s history.'));
  }, [restaurantId, person, date]);

  return (
    <div>
      <button type="button" onClick={onBack} className="mb-4 text-sm font-medium text-gray-600 hover:underline">
        &larr; All marks
      </button>
      <h3 className="mb-4 font-medium text-gray-900">{person.name || 'Team member'} — last {HISTORY_DAYS} days</h3>

      {error && <Alert variant="error">{error}</Alert>}

      {!error && history === null && <p className="text-sm text-gray-500">Loading history…</p>}

      {!error && history !== null && history.length === 0 && (
        <p className="text-sm text-gray-500">No self-marks for this person in the last {HISTORY_DAYS} days.</p>
      )}

      {!error && history !== null && history.length > 0 && (
        <div className="grid grid-cols-5 gap-3 sm:grid-cols-8">
          {history.map((m) => {
            const label = VERDICT_LABEL[m.verdict] || VERDICT_LABEL.ok;
            return (
              <figure key={m.id} className="text-center">
                <Selfie url={m.selfieUrl} size="aspect-square w-full" />
                <figcaption className="mt-1 text-[10px] text-gray-500">
                  {m.date.slice(5, 10)}
                  {!m.accepted && <span className="block font-semibold text-danger-700">{label.text}</span>}
                </figcaption>
              </figure>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** `selfieUrl` is null once the 90-day purge has run — the mark survives, the
 *  photo does not. Rendered as an honest "photo expired" placeholder, never a
 *  broken <img>. */
function Selfie({ url, size }) {
  if (url) {
    return <img src={url} alt="" className={`${size} shrink-0 rounded object-cover`} />;
  }
  return (
    <div className={`${size} flex shrink-0 items-center justify-center rounded bg-gray-100 text-center text-[10px] leading-tight text-gray-400`}>
      Photo<br />expired
    </div>
  );
}
