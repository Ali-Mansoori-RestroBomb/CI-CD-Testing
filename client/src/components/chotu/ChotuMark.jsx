// B8.1 (#217) — a mark on the row a note is about.
//
// The strip says one thing about the whole screen. A mark says "this row".
// It is the same note again (C6), which is why clicking one OPENS THAT NOTE
// rather than navigating away: the row you are looking at is already the
// context, and sending you to the notebook would lose it.
//
// Presentational on purpose. It is handed its note, so it needs no fetch, no
// context and no knowledge of screens — whoever has the marks for a screen
// (`useChotuStrip`) passes the matching one down to the row that owns it.
import { useId, useState } from 'react';
import ChotuNoteCard from './ChotuNoteCard.jsx';

const DOT = {
  urgent: 'bg-red-500',
  attention: 'bg-amber-500',
  info: 'bg-gray-400',
};

/**
 * @param {{ note: object|null|undefined, onRead?, onDone?, onSnooze?, label?: string }} props
 *   `note` absent — the overwhelmingly common case — renders nothing at all.
 */
export default function ChotuMark({ note, onRead, onDone, onSnooze, label }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!note) return null;

  const dot = DOT[note.severity] || DOT.info;
  return (
    <div className="relative inline-block align-middle">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={id}
        aria-label={label || `Chotu: ${note.title || note.body}`}
        className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-gray-100"
      >
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
      </button>

      {/* A div, not a span: the card is an <article>, which is not phrasing content. */}
      {open && (
        <div id={id} className="absolute left-0 top-6 z-30 w-72 max-w-[80vw] rounded-xl border border-gray-200 bg-white shadow-lg">
          <ChotuNoteCard note={note} onRead={onRead} onDone={onDone} onSnooze={onSnooze} />
        </div>
      )}
    </div>
  );
}
