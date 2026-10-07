import KdsOrderHeadline from '../components/KdsOrderHeadline.jsx';

export default function ReadyStrip({ orders, serveStep, onServed, undoable, onUndo }) {
  if (!orders.length) return null;
  return (
    <section data-testid="kds-ready-strip" className="mb-4 rounded-xl border-2 border-green-300 bg-green-50 p-3">
      <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-green-800">Ready ({orders.length})</h2>
      <div className="flex flex-wrap gap-2">
        {orders.map((o) => (
          <div key={o._id} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 shadow-sm">
            <KdsOrderHeadline order={o} primaryClassName="font-mono text-xl font-bold text-green-800" />
            {undoable?.(o._id) && (
              <button type="button" onClick={() => onUndo?.(o._id)}
                className="min-h-[56px] rounded-lg border-2 border-gray-300 bg-white px-4 font-semibold text-gray-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400">
                Undo
              </button>
            )}
            {serveStep && (
              <button type="button" onClick={() => onServed(o)}
                className="min-h-[56px] rounded-lg bg-green-600 px-4 font-bold text-white focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400">
                Served
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
