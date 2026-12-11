// B8.1 (#217) — Chotu's one line on a screen.
//
// The same note the notebook shows, at a smaller size (C6). One per screen,
// and HIDDEN WHEN EMPTY: a strip that is always there stops being read within
// a week, so "nothing" has to be the ordinary state and has to render as
// nothing at all — no placeholder, no empty bar, no reserved height.
//
// It is one line because it sits above somebody's work. The notebook is where
// a note is read properly; this only has to be enough to decide whether to go
// there now.
import { Link } from 'react-router-dom';
import Chotu from './Chotu.jsx';
import { useChotuStrip } from './useChotuStrip.js';

const TONE = {
  urgent: 'border-red-200 bg-red-50 text-red-900',
  attention: 'border-amber-200 bg-amber-50 text-amber-900',
  info: 'border-gray-200 bg-white text-gray-800',
};
const FACE = { urgent: 'alert', attention: 'alert', info: 'idle' };

export default function ChotuStrip({ screen }) {
  const { note, more, dismiss } = useChotuStrip(screen);
  if (!note) return null;

  const tone = TONE[note.severity] || TONE.info;
  return (
    <div
      role="status"
      aria-label="Chotu"
      className={`mb-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${tone}`}
    >
      <Chotu state={FACE[note.severity] || 'idle'} size={22} decorative />
      <p className="min-w-0 flex-1 truncate">
        {note.title ? <span className="font-semibold">{note.title} </span> : null}
        {note.body}
      </p>

      {note.deepLink && (
        <Link to={note.deepLink} className="shrink-0 text-xs font-semibold underline">
          Dekho
        </Link>
      )}
      {more > 0 && (
        <Link to="/chotu" className="shrink-0 text-xs font-medium underline opacity-80">
          +{more} aur
        </Link>
      )}
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dekh liya"
        title="Dekh liya"
        className="shrink-0 rounded p-1 opacity-60 hover:opacity-100"
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M3 3l10 10M13 3L3 13" />
        </svg>
      </button>
    </div>
  );
}
