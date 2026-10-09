import PressButton from './PressButton.jsx';

/**
 * Rendered whenever batchSameItems is on (the board decides), empty or not —
 * a fixed-height single row that scrolls sideways, so the card grid never
 * shifts as batches come and go. See ReadyStrip for why that matters on a TV.
 */
export default function BatchStrip({ rows, onMake, pending, tracker, isScreen }) {
  return (
    <section data-testid="kds-batch-strip" className="mb-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-3">
      <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-amber-800">Make together</h2>
      <div data-testid="kds-batch-row" className="flex h-20 flex-nowrap items-stretch gap-2 overflow-x-auto overflow-y-hidden">
        {rows.length === 0 && (
          <p className="self-center px-1 text-base text-amber-800/70">Nothing to make together</p>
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
              className="min-h-[56px] shrink-0 rounded-lg bg-white px-4 text-left shadow-sm hover:bg-amber-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400 aria-disabled:opacity-60">
              <span className="text-lg font-bold">
                {busy ? 'Saving…' : `${b.name}${b.variantLabel ? ` ${b.variantLabel}` : ''} ×${b.total}`}
              </span>
              <span className="block max-w-[16rem] truncate text-xs text-gray-600">{b.entries.map((e) => e.label).join(', ')}</span>
            </PressButton>
          );
        })}
      </div>
    </section>
  );
}
