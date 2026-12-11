/**
 * Line-art illustrations for the Platform pages.
 *
 * Drawn here rather than pulled from a set: this project has no icon library
 * and never uses emoji, and a generic pack would not have a QR table tent or a
 * pickup token stand in it anyway. Each one is a concrete object — a table, a
 * scooter, a clock — never an abstraction, because a drawing of "reliability"
 * is a shape nobody reads.
 *
 * All of them are `currentColor` stroke on a 48-unit grid, so they take their
 * weight from the surrounding text and one accented element can be tinted by
 * putting a colour class on that path alone. Nothing here is a product
 * screenshot or pretends to be — the real screens on these pages are captures.
 */

/* ── The four channels ── */

/* Redrawn once: the first version put a tent, a table and a phone in the same
   48 units and at 56px they merged into a scribble. One object, bigger. */
export function ArtTable(props) {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" {...props}>
      {/* café table, seen slightly from above */}
      <ellipse cx="24" cy="33" rx="16" ry="5" />
      <path d="M24 33v8" />
      <path d="M18 43h12" />
      {/* the A-frame tent standing on it, with the code on the face */}
      <path className="text-ember" d="M15.5 31L24 9l8.5 22" />
      <path className="text-ember" d="M15.5 31h17" />
      <path className="text-ember" d="M20.6 22.5h2.6v2.6h-2.6zM25.2 22.5h2.6v2.6h-2.6zM20.6 17.2h2.6v2.6h-2.6z" />
    </svg>
  );
}

export function ArtCounter(props) {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" {...props}>
      {/* counter */}
      <path d="M7 30h34v9H7z" />
      <path d="M7 30l3-5h28l3 5" />
      {/* token stand */}
      <path className="text-ember" d="M18 25v-6.5" />
      <rect className="text-ember" x="12.5" y="8.5" width="11" height="9" rx="1.6" />
      <path className="text-ember" d="M16.6 11.6h2.1v3.5M16.6 15.1h4" />
      {/* cup waiting */}
      <path d="M28 25v-5.5h7V25" />
      <path d="M35 21h2a1.8 1.8 0 010 3.5h-2" />
    </svg>
  );
}

export function ArtDelivery(props) {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" {...props}>
      {/* scooter */}
      <circle cx="12" cy="33" r="5" />
      <circle cx="35" cy="33" r="5" />
      <path d="M17 33h13" />
      <path d="M12 28.5l4.5-9H23" />
      <path d="M30 33l-2.5-9h-4" />
      <path d="M27.5 24h6l2 9" />
      {/* the box on the back */}
      <rect className="text-ember" x="30" y="14" width="12" height="9" rx="1.6" />
      <path className="text-ember" d="M36 14v9M30 18.5h12" />
    </svg>
  );
}

/* Redrawn once: the touch point and the button overlapped into one blob. The
   ring is now clear of the button and reads as a tap. */
export function ArtKiosk(props) {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" {...props}>
      {/* tablet on a stand */}
      <rect x="10" y="6" width="24" height="28" rx="2.6" />
      <path d="M22 34v6" />
      <path d="M15 42h14" />
      {/* menu lines, then the button being pressed */}
      <path d="M14.5 12h15M14.5 16.5h9.5" />
      <rect className="text-ember" x="14.5" y="23" width="15" height="6" rx="3" />
      {/* the tap: a ring landing on the button, with two radiating arcs */}
      <circle className="text-ember" cx="31" cy="31.5" r="3.4" />
      <path className="text-ember" d="M36 27.5a7 7 0 010 8M39.5 24.5a11.5 11.5 0 010 14" />
    </svg>
  );
}

/* ── Small glyphs for the proof grid ── */

export function GlyphNoApp(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="6" y="2.5" width="12" height="19" rx="2.2" />
      <path d="M10.5 5.5h3" />
      <path className="text-ember" d="M9.5 12.5l2.5 2.5 2.5-2.5M12 8.5V15" />
    </svg>
  );
}

export function GlyphNote(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M3.5 5.5A2 2 0 015.5 3.5h13a2 2 0 012 2v8a2 2 0 01-2 2H9l-4.5 4v-4H5.5a2 2 0 01-2-2z" />
      <path className="text-ember" d="M7.5 7.5h9M7.5 11h5.5" />
    </svg>
  );
}

/* Redrawn: the first version's bowl arc was a malformed elliptical path and
   rendered as a squiggle at 22px. A plate and a strike is unambiguous. */
export function GlyphStock(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="12" cy="12.5" r="8.5" />
      <circle cx="12" cy="12.5" r="4.3" />
      <path className="text-ember" d="M6 6.5l12 12" />
    </svg>
  );
}

/* Redrawn: a cup, a plate and a sparkle in 24 units was three ideas fighting.
   Two objects and the plus between them says "goes with" on its own. */
export function GlyphPair(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M2.5 8.5h6.5v6a3.2 3.2 0 01-3.2 3.2H5.7A3.2 3.2 0 012.5 14.5z" />
      <path d="M9 10h1.4a1.9 1.9 0 010 3.8H9" />
      <path className="text-ember" d="M13 13h3.4M14.7 11.3v3.4" />
      <circle cx="19.8" cy="13" r="3.2" />
    </svg>
  );
}

export function GlyphClock(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="12" cy="12.5" r="8.5" />
      <path className="text-ember" d="M12 7.5v5l3.2 2" />
    </svg>
  );
}

/* Redrawn: the original's 1.6-unit dots on a hairline read as a dash. */
export function GlyphTrack(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M4 12.5h15" />
      <circle cx="4.5" cy="12.5" r="2.1" fill="currentColor" stroke="none" />
      <circle cx="11.5" cy="12.5" r="2.1" fill="currentColor" stroke="none" />
      <circle className="text-ember" cx="19" cy="12.5" r="3.2" />
    </svg>
  );
}

/* ── Inventory and analytics ──
   The set above was drawn for QR ordering, and reaching for it here put a
   phone-with-a-download-arrow beside "a dish removes itself from the menu".
   A near-enough glyph is worse than none: the reader stops to work out what
   the picture meant instead of reading the line it sits above. */

/* Stock leaving the store because something sold.
   Redrawn once: the first version tucked the out-arrow into the crate's top
   right corner and at 22px it read as a speck of dirt on a box. The arrow is
   the whole point, so it is now the same weight as the crate and clear of it. */
export function GlyphDrawdown(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M2.5 9.5L5 7h6l2.5 2.5v9A1.5 1.5 0 0112 20H4a1.5 1.5 0 01-1.5-1.5z" />
      <path d="M2.5 9.5h11" />
      <path className="text-ember" d="M15.5 13.5h6M18.5 10.5l3 3-3 3" />
    </svg>
  );
}

/* An append-only ledger: ruled lines and a new one being added. */
export function GlyphLedger(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M5 3.5h11a2 2 0 012 2v15H7a2 2 0 01-2-2z" />
      <path d="M8.5 8h7M8.5 11.5h7" />
      <path className="text-ember" d="M8.5 15h4" />
      <path className="text-ember" d="M15.5 16.5h4M17.5 14.5v4" />
    </svg>
  );
}

/* A jar down to its last inch, against the mark you said never to pass.
   Redrawn once: the first version put an arrow outside the container pointing
   at nothing, which read as an artefact rather than as a level. */
export function GlyphGauge(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M8.5 2.5h5" />
      <path d="M7 5.5h10v14a2 2 0 01-2 2H9a2 2 0 01-2-2z" />
      {/* how much is left */}
      <path className="text-ember" d="M7 17h10" />
      {/* the level you set, marked on the outside */}
      <path d="M18.5 11h3M2.5 11h3" />
    </svg>
  );
}

/* What a plate costs: a coin, not an abstraction. */
export function GlyphRupee(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path className="text-ember" d="M9.5 8h5M9.5 10.8h5M13 8v1.4a1.4 1.4 0 01-1.4 1.4H9.5L13.5 16" />
    </svg>
  );
}

/* Automatic, overridden by hand. */
export function GlyphSwitch(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="2.5" y="7" width="19" height="10" rx="5" />
      <circle className="text-ember" cx="16.5" cy="12" r="3" fill="currentColor" stroke="none" />
    </svg>
  );
}

/* One line rising, one falling — what moved, and which way. */
export function GlyphMovers(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path className="text-ember" d="M3.5 15.5l5-5 3 3 5-5" />
      <path className="text-ember" d="M14 8.5h3.5V12" />
      <path d="M3.5 20h17" />
    </svg>
  );
}

/* Who came back: two figures, one of them already known. */
export function GlyphPeople(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19.5a5.5 5.5 0 0111 0" />
      <circle className="text-ember" cx="17.5" cy="9.5" r="2.4" />
      <path className="text-ember" d="M14 18.5a3.8 3.8 0 017 -2.2" />
    </svg>
  );
}

/* The last card on the page: a list you can act on. */
export function GlyphList(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M10.5 6.5h9M10.5 12h9M10.5 17.5h9" />
      <path className="text-ember" d="M4 6.2l1.5 1.5L8 5" />
      <path className="text-ember" d="M4 11.7l1.5 1.5L8 10.5" />
      <path d="M4.2 17.5h3.6" />
    </svg>
  );
}

/* Data files name an illustration; this is the only place the name resolves. */
export const ART = {
  table: ArtTable,
  counter: ArtCounter,
  delivery: ArtDelivery,
  kiosk: ArtKiosk,
  noapp: GlyphNoApp,
  note: GlyphNote,
  stock: GlyphStock,
  pair: GlyphPair,
  clock: GlyphClock,
  track: GlyphTrack,
  drawdown: GlyphDrawdown,
  ledger: GlyphLedger,
  gauge: GlyphGauge,
  rupee: GlyphRupee,
  switch: GlyphSwitch,
  movers: GlyphMovers,
  people: GlyphPeople,
  list: GlyphList,
};
