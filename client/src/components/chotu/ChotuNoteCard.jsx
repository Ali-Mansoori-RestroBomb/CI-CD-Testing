// client/src/components/chotu/ChotuNoteCard.jsx
// One note, wherever it appears (B7.1, #214). C6: there is ONE note type, so the
// card that shows an urgent alert at the top of the notebook is the same card the
// KYA HUA stream scrolls — only `compact` differs.
import { Link } from 'react-router-dom';

const SEVERITY = {
  urgent: { ring: 'border-red-200 bg-red-50', dot: 'bg-red-500', label: 'Zaroori' },
  attention: { ring: 'border-amber-200 bg-amber-50', dot: 'bg-amber-500', label: 'Dhyaan do' },
  info: { ring: 'border-gray-200 bg-white', dot: 'bg-gray-300', label: null },
};

/** "abhi", "25 min", "3 ghante" — a note's age in the words the notes themselves use. */
export function noteAge(createdAt, now = Date.now()) {
  const mins = Math.floor((now - new Date(createdAt).getTime()) / 60000);
  if (!Number.isFinite(mins) || mins < 1) return 'abhi';
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ghante`;
  return `${Math.floor(hours / 24)} din`;
}

export default function ChotuNoteCard({ note, onRead, onDone, onSnooze, onAsk, compact = false }) {
  const tone = SEVERITY[note.severity] || SEVERITY.info;
  const unread = note.status === 'unread';

  return (
    <article
      className={`rounded-xl border p-3 ${tone.ring} ${unread ? '' : 'opacity-80'}`}
      aria-label={note.title || note.body}
    >
      <div className="flex items-start gap-2">
        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          {note.title && <p className="text-sm font-semibold text-gray-900">{note.title}</p>}
          <p className="break-words text-sm text-gray-700">{note.body}</p>
          <p className="mt-1 text-xs text-gray-500">
            {tone.label ? `${tone.label} · ` : ''}{note.topic} · {noteAge(note.createdAt)}
          </p>
        </div>
      </div>

      {!compact && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {note.deepLink && (
            <Link
              to={note.deepLink}
              onClick={() => unread && onRead?.(note)}
              className="rounded-lg bg-gray-900 px-3 py-1.5 text-xs font-semibold text-white"
            >
              Dekho
            </Link>
          )}
          <button
            type="button"
            onClick={() => onAsk?.(note)}
            className="rounded-lg border border-blue-200 px-3 py-1.5 text-xs font-semibold text-blue-700"
          >
          Ask about this
          </button>
          {note.status !== 'done' && (
            <button type="button" onClick={() => onDone?.(note)} className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-700">
              Ho gaya
            </button>
          )}
          {note.status !== 'done' && (
            <button type="button" onClick={() => onSnooze?.(note, 120)} className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-700">
              Baad mein
            </button>
          )}
          {unread && (
            <button type="button" onClick={() => onRead?.(note)} className="text-xs font-medium text-gray-500 underline">
              Dekh liya
            </button>
          )}
        </div>
      )}
    </article>
  );
}
