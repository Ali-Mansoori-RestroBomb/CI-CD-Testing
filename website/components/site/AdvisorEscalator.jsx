'use client';
import { useEffect, useRef, useState } from 'react';
import { ADVISOR_CARDS } from '../../data/advisorCards';

const SEVERITY_CLASS = {
  urgent: 'text-urgent border-[rgba(255,110,110,.34)] bg-[rgba(255,110,110,.18)]',
  acting: 'text-acting border-[rgba(255,196,107,.36)] bg-[rgba(255,196,107,.18)]',
  done:   'text-done border-[rgba(110,231,183,.32)] bg-[rgba(110,231,183,.15)]',
  info:   'text-info border-[rgba(150,180,255,.30)] bg-[rgba(150,180,255,.15)]',
};

const TREADS = [
  { left: -40, top: 352 }, { left: 130, top: 266 }, { left: 300, top: 180 },
  { left: 470, top: 94 },  { left: 640, top: 8 },
];

export default function AdvisorEscalator({ cards = ADVISOR_CARDS }) {
  const steps = cards.slice(0, 6);
  const [paused, setPaused] = useState(false);
  const [open, setOpen] = useState(null);
  const stage = useRef(null);
  const scrub = useRef(0);
  const dialog = useRef(null);
  const opener = useRef(null);

  /* Dialog a11y: Escape must close it, so the listener goes on the document —
     binding onKeyDown to the overlay div only fires when focus is already
     inside it, and focus stays on the card that opened it. Focus moves into
     the dialog on open and returns to that card on close. */
  useEffect(() => {
    if (!open) { opener.current?.focus(); return; }
    dialog.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') setOpen(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const drag = useRef(null);
  const moved = useRef(0);

  /** Walk the flight by `d` seconds of animation time. */
  const step = (d) => {
    if (!stage.current) return;
    scrub.current = Math.max(0, scrub.current + d);
    stage.current.style.setProperty('--t', scrub.current.toFixed(2));
  };

  /** Wheel scrubs the flight: pause, then walk --t forward or back. */
  const onWheel = (e) => {
    setPaused(true);
    step(e.deltaY * 0.02);
  };

  /** Drag does the same, horizontally — one card per ~120px pulled. */
  const onPointerDown = (e) => {
    drag.current = e.clientX;
    moved.current = 0;
    setPaused(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (drag.current === null) return;
    const dx = e.clientX - drag.current;
    drag.current = e.clientX;
    moved.current += Math.abs(dx);
    step(-dx * 0.03);
  };
  /* Touch has no hover, so `mouseleave` never fires to un-pause after a swipe.
     Without this, the first finger-swipe past the hero freezes the flight for
     the rest of the session on every phone wide enough to render the 3D
     (381-720px — which is most of them). Mouse keeps hover-pause semantics. */
  const onPointerUp = (e) => {
    drag.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (e.pointerType !== 'mouse') setPaused(false);
  };

  return (
    <>
      <div
        ref={stage}
        className="rb-esc"
        data-paused={paused}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {TREADS.map((t) => (
          <span key={`${t.left}-${t.top}`} aria-hidden="true" className="rb-tread" style={{ left: t.left, top: t.top }} />
        ))}

        {steps.map((card, i) => (
          <button
            key={card.id}
            type="button"
            className="rb-step glass rounded-[20px] px-4 py-3.5"
            style={{ '--i': i }}
            onClick={(e) => {
              /* A scrub ends in a native click on the card it started over.
                 Past ~8px of travel, treat it as a drag, not a tap. */
              if (moved.current > 8) { moved.current = 0; return; }
              opener.current = e.currentTarget;
              setOpen(card);
            }}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
          >
            <span className="mb-2 flex items-center justify-between">
              <span className={`rounded-full border px-2.5 py-0.5 text-[10px] uppercase tracking-[.11em] ${SEVERITY_CLASS[card.severity]}`}>
                {card.label}
              </span>
              <span className="text-[12px] text-low">{card.amount}</span>
            </span>
            <span className="block text-[13.5px] leading-[1.45] text-hi/95">{card.text}</span>
            {card.action && (
              <span className="mt-2.5 inline-block rounded-full bg-gradient-to-b from-[#ffd9a8] to-[#ffa05c] px-3.5 py-1.5 text-[12px] font-semibold text-[#231108]">
                {card.action}
              </span>
            )}
          </button>
        ))}
      </div>

      {open && (
        <div
          ref={dialog}
          tabIndex={-1}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 outline-none"
          role="dialog"
          aria-modal="true"
          aria-label={open.text}
          onClick={() => setOpen(null)}
        >
          <div className="glass max-w-md rounded-3xl p-6" onClick={(e) => e.stopPropagation()}>
            <p className="text-[10px] uppercase tracking-[.14em] text-low">Behind this advice</p>
            <p className="mt-3 text-[15px] leading-relaxed text-hi">{open.text}</p>
            <p className="mt-4 font-mono text-[12px] text-acting">{open.skill}</p>
            <a href={open.href} className="mt-5 inline-block rounded-full border border-glassline px-4 py-2 text-[13px] text-hi hover:bg-glass">
              See how it works →
            </a>
          </div>
        </div>
      )}
    </>
  );
}
