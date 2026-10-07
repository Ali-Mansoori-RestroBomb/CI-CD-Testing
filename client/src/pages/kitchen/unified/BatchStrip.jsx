export default function BatchStrip({ rows, onMake, pending }) {
  if (!rows.length) return null;
  return (
    <section className="mb-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-3">
      <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-amber-800">Make together</h2>
      <div className="flex flex-wrap gap-2">
        {rows.map((b) => {
          const busy = !!pending?.(b.key);
          return (
            <button key={b.key} type="button" aria-label={`Make together ${b.name} ×${b.total}`}
              // Fix round 1 item 6: a batch tap had no pending state at all, so a
              // double-tap (easy on an air-mouse) fired the same done-many twice.
              aria-disabled={busy ? 'true' : undefined}
              onClick={() => { if (busy) return; onMake(b.entries, b.key); }}
              className="min-h-[56px] rounded-lg bg-white px-4 text-left shadow-sm hover:bg-amber-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400 aria-disabled:opacity-60">
              <span className="text-lg font-bold">
                {busy ? 'Saving…' : `${b.name}${b.variantLabel ? ` ${b.variantLabel}` : ''} ×${b.total}`}
              </span>
              <span className="block text-xs text-gray-600">{b.entries.map((e) => e.label).join(', ')}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
