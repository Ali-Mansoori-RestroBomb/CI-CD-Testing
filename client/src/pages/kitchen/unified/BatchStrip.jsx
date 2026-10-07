export default function BatchStrip({ rows, onMake }) {
  if (!rows.length) return null;
  return (
    <section className="mb-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-3">
      <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-amber-800">Make together</h2>
      <div className="flex flex-wrap gap-2">
        {rows.map((b) => (
          <button key={b.key} type="button" aria-label={`Make together ${b.name} ×${b.total}`} onClick={() => onMake(b.entries)}
            className="min-h-[56px] rounded-lg bg-white px-4 text-left shadow-sm hover:bg-amber-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400">
            <span className="text-lg font-bold">{b.name}{b.variantLabel ? ` ${b.variantLabel}` : ''} ×{b.total}</span>
            <span className="block text-xs text-gray-600">{b.entries.map((e) => e.label).join(', ')}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
