import PressButton from './PressButton.jsx';

/**
 * Rendered whenever batchSameItems is on (the board decides), empty or not —
 * a fixed-height single row that scrolls sideways, so the card grid never
 * shifts as batches come and go. See ReadyStrip for why that matters on a TV.
 * 48 px like the top row (it was ~150 px and halved a TV's grid).
 */
export default function BatchStrip({ rows, onMake, pending, tracker, isScreen }) {
  return (
    <section data-testid="kds-batch-strip" className="mb-2 flex h-12 items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2 text-sm">
      <span className="shrink-0 font-semibold text-amber-900">Make together:</span>
      <div data-testid="kds-batch-row" className="flex h-full min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-x-auto overflow-y-hidden">
        {rows.length === 0 && (
          <span className="text-amber-800/70">none</span>
        )}
        {rows.map((b) => {
          const busy = !!pending?.(b.key);
          return (
            // A PressButton like every other board control: the press tracker
            // (a tap is down+up on this control, trailing click de-duped) and a
            // `data-kds-nav` id outside any card, so it joins the D-pad top bar.
            <PressButton key={b.key} tracker={tracker} isScreen={isScreen} id={`batch:${b.key}`}
              aria-label={`Make together ${b.name} ×${b.total}`}
              // Fix round 1 item 6: a batch tap had no pending state at all, so a
              // double-tap (easy on an air-mouse) fired the same done-many twice.
              ignore={busy}
              aria-disabled={busy ? 'true' : undefined}
              onTap={() => onMake(b.entries, b.key)}
              className="flex h-11 min-h-[44px] max-w-[20rem] shrink-0 items-center gap-2 rounded-md bg-white px-3 text-left shadow-sm hover:bg-amber-100 active:bg-amber-200 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400 aria-disabled:opacity-60">
              <span className="shrink-0 font-bold">
                {busy ? 'Saving…' : `${b.name}${b.variantLabel ? ` ${b.variantLabel}` : ''} ×${b.total}`}
              </span>
              <span className="min-w-0 truncate text-xs text-gray-600">{b.entries.map((e) => e.label).join(', ')}</span>
            </PressButton>
          );
        })}
      </div>
    </section>
  );
}
